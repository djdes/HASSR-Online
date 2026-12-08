import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { checklistInspectionReadWhere, checklistInspectionsInArea, requireChecklistAccess } from "@/lib/custom-checklists.server";
import { assignmentForStart } from "@/lib/checklist-assignments.server";
import { visibleObjectBuildingIds } from "@/lib/point-objects.server";
import { recordAuditLog } from "@/lib/audit-log";
import { checklistDefinitionSchema, type ChecklistAnswers } from "@/lib/custom-checklists";
import { hasChecklistRowSource } from "@/lib/custom-checklist-rows";
import { applyServingDishes } from "@/lib/serving-dishes";
import { loadServingDishes } from "@/lib/serving-dishes.server";
import { CHECKLIST_KIND, OWN_JOURNAL_KIND, parseOwnJournalSheet } from "@/lib/own-journals";
import { ownJournalOpenTo } from "@/lib/own-journals.server";
import { ownJournalColumns } from "@/lib/own-journal-sheet";
import { scheduleForNewRecord } from "@/lib/own-journal-schedule.server";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { orgLockedResponse } from "@/lib/org-trial.server";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";
export async function GET() {
  const auth = await requireChecklistAccess(); if (!auth.ok) return auth.response;
  const rows = await db.checklistInspection.findMany({ where: { ...checklistInspectionReadWhere({ organizationId: auth.organizationId, canManage: auth.canManage, userId: auth.session.user.id }), template: { kind: CHECKLIST_KIND } }, select: { id: true, title: true, templateVersion: true, createdByName: true, completedByName: true, status: true, createdAt: true, completedAt: true, assignmentId: true, reviewedAt: true, reviewedByName: true, createdById: true }, orderBy: { createdAt: "desc" }, take: 200 });
  // Точка (2026-11-01, «точка видит только своё»): проверок другой точки в списке нет.
  const inspections = (await checklistInspectionsInArea(auth.session, auth.organizationId, rows)).map(({ createdById: _createdById, ...row }) => row);
  return NextResponse.json({ inspections }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(request: Request) {
  const auth = await requireChecklistAccess("write"); if (!auth.ok) return auth.response;
  const parsed = z.object({ templateId: z.string().min(1), assignmentId: z.string().min(1).max(100).optional() }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Выберите шаблон" }, { status: 400 });
  const template = await db.checklistTemplate.findFirst({ where: { id: parsed.data.templateId, organizationId: auth.organizationId, archived: false } });
  if (!template) return NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });
  // Запись своего журнала («Свои журналы», 2026-12-07): тариф от «Стандарта», журнал
  // ведётся на точке человека и, если в журнале выбрано «Кто заполняет», его должностью. Незавершённая запись у человека одна: начатая по
  // текущей структуре продолжается, по старой — начинается заново. Расписание
  // (2026-12-08) запись находит сама: своё незакрытое на сегодня, у руководителя —
  // незакрытое в его области; клиент расписание не выбирает.
  let assignmentId: string | null = null;
  if (template.kind === OWN_JOURNAL_KIND) {
    const locked = await orgLockedResponse(auth.organizationId);
    if (locked) return locked;
    const feature = await checkPlanFeature(auth.organizationId, "ownJournals", "own-journals:fill");
    if (!feature.ok) return limitResponse(feature);
    if (parsed.data.assignmentId || !(await ownJournalOpenTo(auth.session, parseOwnJournalSheet(template.sheet)))) {
      return NextResponse.json({ error: "Журнал не найден" }, { status: 404 });
    }
    const structure = checklistDefinitionSchema.safeParse(template.definition);
    if (!structure.success || ownJournalColumns(structure.data).length === 0) {
      return NextResponse.json({ error: "В журнале нет критериев — добавьте их в конструкторе" }, { status: 400 });
    }
    const mine = { organizationId: auth.organizationId, templateId: template.id, createdById: auth.session.user.id, status: "draft" };
    assignmentId = await scheduleForNewRecord({ session: auth.session, organizationId: auth.organizationId, journalId: template.id, now: new Date() });
    const draft = await db.checklistInspection.findFirst({ where: { ...mine, templateVersion: template.version }, orderBy: { createdAt: "desc" }, select: { id: true, assignmentId: true } });
    if (draft) {
      if (assignmentId && draft.assignmentId !== assignmentId) await db.checklistInspection.update({ where: { id: draft.id }, data: { assignmentId } });
      return NextResponse.json({ id: draft.id, resumed: true }, { status: 200 });
    }
    await db.checklistInspection.deleteMany({ where: mine });
  }
  // Проверка по назначению: назначение живое, сегодня есть период, человек — получатель
  // (руководитель — и не получатель, но только по назначению своей точки).
  if (parsed.data.assignmentId) {
    const check = await assignmentForStart({ organizationId: auth.organizationId, assignmentId: parsed.data.assignmentId, templateId: template.id, user: auth.session.user, now: new Date(), points: await visibleObjectBuildingIds(auth.session) });
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
    assignmentId = check.id;
    // Уже начатая этим человеком проверка по назначению — продолжаем её, а не плодим черновики.
    const draft = await db.checklistInspection.findFirst({ where: { organizationId: auth.organizationId, assignmentId, createdById: auth.session.user.id, status: "draft" }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (draft) return NextResponse.json({ id: draft.id, resumed: true }, { status: 200 });
  }
  // Строки из данных (05.11.2026): блюда на раздаче — сегодняшний бракераж точки
  // и готовая продукция справочника — ложатся в снимок при старте проверки.
  let snapshot = (template.definition ?? {}) as Prisma.InputJsonValue;
  let answers: ChecklistAnswers = {};
  const definition = checklistDefinitionSchema.safeParse(template.definition);
  if (definition.success && hasChecklistRowSource(definition.data, "serving_dishes")) {
    const dishes = await loadServingDishes({ organizationId: auth.organizationId, points: await visibleObjectBuildingIds(auth.session) });
    const applied = applyServingDishes(definition.data, dishes);
    snapshot = JSON.parse(JSON.stringify(applied.definition)) as Prisma.InputJsonValue;
    answers = applied.answers;
  }
  const inspection = await db.checklistInspection.create({ data: { organizationId: auth.organizationId, templateId: template.id, templateVersion: template.version, title: template.title, snapshot, answers, createdById: auth.session.user.id, createdByName: auth.session.user.name ?? "", assignmentId }, select: { id: true } });
  await recordAuditLog({ request, session: auth.session, organizationId: auth.organizationId, action: "checklist.inspection_create", entity: "ChecklistInspection", entityId: inspection.id, details: { templateId: template.id, version: template.version, assignmentId } });
  return NextResponse.json(inspection, { status: 201 });
}
