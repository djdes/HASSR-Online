import { NextResponse, after } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { checklistInspectionInArea } from "@/lib/custom-checklists.server";
import { checklistAnswersSchema, checklistDefinitionSchema } from "@/lib/custom-checklists";
import { checklistEvidenceSchema, checklistInstancesSchema } from "@/lib/custom-checklist-rules";
import { ChecklistRunError, evaluateChecklistRun, expandChecklistDefinition, pruneChecklistRun, validateChecklistRun } from "@/lib/custom-checklist-runtime";
import { validateChecklistStoredFiles } from "@/lib/custom-checklist-files.server";
import { canCorrectRecord, changedAnswers } from "@/lib/own-journal-inline";
import { notifyOwnJournalViolation } from "@/lib/own-journal-schedule.server";
import type { OwnJournalLabels } from "@/lib/own-journal-sheet";
import { OWN_JOURNAL_NOT_FOUND, loadOwnJournal, ownJournalTimeZone, requireOwnJournalAccess } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; recordId: string }> };
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const RECORD_NOT_FOUND = "Запись не найдена";
/** Сравнение без оглядки на порядок ключей: jsonb хранит их в своём порядке. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

/** Ответы в журнале действий — теми же словами, что на листе. */
const AUDIT_LABELS: OwnJournalLabels = {
  yes: "Да",
  no: "Нет",
  na: "Не применимо",
  checked: "Да",
  unchecked: "Нет",
  signed: "Подписано",
  photos: (count) => `Фото: ${count}`,
};

/**
 * PATCH /api/journals/own/[id]/records/[recordId] — исправить сохранённую запись
 * (2026-12-08). Кто ведёт журналы — любую запись своей области; автор — свою в
 * день записи. Ответы проверяются как у новой записи, по снимку структуры самой
 * записи; время и автор остаются, итог пересчитывается, на запись ложится
 * отметка «исправлено: кто, когда»; что изменилось — в журнале действий.
 */
export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("write", { source: "own-journals:record-edit" });
  if (!auth.ok) return auth.response;
  const parsed = z
    .object({ answers: checklistAnswersSchema, evidence: checklistEvidenceSchema, updatedAt: z.iso.datetime() })
    .strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Проверьте ответы" }, { status: 400 });
  const { id, recordId } = await ctx.params;
  const journal = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  const where = { id: recordId, organizationId: auth.organizationId, templateId: id, status: "completed" };
  const current = await db.checklistInspection.findFirst({ where });
  if (!current || !current.completedAt || !(await checklistInspectionInArea(auth.session, auth.organizationId, current))) {
    return NextResponse.json({ error: RECORD_NOT_FOUND }, { status: 404 });
  }
  const now = new Date();
  const allowed = canCorrectRecord({
    manager: auth.canManage,
    userId: auth.session.user.id,
    authorId: current.completedById ?? current.createdById,
    completedAt: current.completedAt,
    now,
    timeZone: await ownJournalTimeZone(auth.organizationId),
  });
  if (!allowed) {
    return NextResponse.json({ error: "Исправить запись может её автор в день записи или руководитель" }, { status: 403 });
  }
  let definition;
  try {
    definition = expandChecklistDefinition(checklistDefinitionSchema.parse(current.snapshot), checklistInstancesSchema.parse(current.categoryInstances ?? {}));
  } catch (error) {
    return NextResponse.json({ error: error instanceof ChecklistRunError ? error.message : "Проверьте структуру журнала" }, { status: 400 });
  }
  const errors = validateChecklistRun(definition, parsed.data.answers, parsed.data.evidence, true);
  if (Object.keys(errors).length) return NextResponse.json({ error: "Проверьте ответы и обязательные подтверждения", errors }, { status: 400 });
  const clean = pruneChecklistRun(definition, parsed.data.answers, parsed.data.evidence);
  // Сохранили без изменений — отметки «исправлено» не будет.
  if (stable(clean) === stable({ answers: current.answers ?? {}, evidence: current.evidence ?? {} })) {
    if (current.updatedAt.toISOString() !== parsed.data.updatedAt) {
      return NextResponse.json({ error: "Запись изменена в другой вкладке. Обновите страницу." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, changed: false });
  }
  const outcome = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ChecklistInspection" WHERE id = ${recordId} AND "organizationId" = ${auth.organizationId} FOR UPDATE`;
    const locked = await tx.checklistInspection.findFirst({ where, select: { updatedAt: true } });
    if (!locked || locked.updatedAt.toISOString() !== parsed.data.updatedAt) {
      return { error: "Запись изменена в другой вкладке. Обновите страницу.", status: 409 };
    }
    if (!(await validateChecklistStoredFiles(tx, auth.organizationId, recordId, definition, clean.answers, clean.evidence))) {
      return { error: "Файл недоступен или относится к другой записи", status: 400 };
    }
    const result = evaluateChecklistRun(definition, clean.answers);
    await tx.checklistInspection.update({
      where: { id: recordId },
      data: {
        answers: json(clean.answers),
        evidence: json(clean.evidence),
        result: json(result),
        editedAt: now,
        editedById: auth.session.user.id,
        editedByName: auth.session.user.name ?? "",
      },
    });
    return { result };
  });
  if ("error" in outcome) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  const changes = changedAnswers(definition, { answers: current.answers, evidence: current.evidence }, clean, AUDIT_LABELS);
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.record_edit",
    entity: "ChecklistInspection",
    entityId: recordId,
    details: {
      journalId: id,
      title: journal.title,
      completedAt: current.completedAt.toISOString(),
      completedByName: current.completedByName,
      violations: outcome.result.violations.length,
      changes: changes.slice(0, 60),
    },
  });
  // Исправление, после которого нарушение осталось или появилось, — то же
  // сообщение, что о новой записи; одно на запись и человека (повтор отсекается),
  // автору записи и тому, кто исправил, — нет.
  if (outcome.result.violations.length > 0) {
    const editorId = auth.session.user.id;
    after(async () => {
      try {
        const sent = await notifyOwnJournalViolation(recordId, { skipUserId: editorId });
        console.info(`[own-journals] violation notify ${recordId} (edit): ${sent.sent > 0 ? `sent ${sent.sent}` : sent.reason ?? "not-sent"}`);
      } catch (error) {
        console.error("[own-journals] violation notify failed", error);
      }
    });
  }
  return NextResponse.json({ ok: true, changed: true, violations: outcome.result.violations.length });
}

/**
 * DELETE /api/journals/own/[id]/records/[recordId] — убрать ошибочную запись с
 * листа. Только тот, кто ведёт журналы (`journals.manage`); кто и что удалил —
 * в журнале действий.
 */
export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:record-delete" });
  if (!auth.ok) return auth.response;
  const { id, recordId } = await ctx.params;
  const journal = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  const record = await db.checklistInspection.findFirst({
    where: { id: recordId, organizationId: auth.organizationId, templateId: id },
    select: { id: true, createdById: true, assignmentId: true, completedAt: true, completedByName: true, status: true },
  });
  if (!record || !(await checklistInspectionInArea(auth.session, auth.organizationId, record))) {
    return NextResponse.json({ error: RECORD_NOT_FOUND }, { status: 404 });
  }
  await db.checklistInspection.deleteMany({ where: { id: recordId, organizationId: auth.organizationId, templateId: id } });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.record_delete",
    entity: "ChecklistInspection",
    entityId: recordId,
    details: {
      journalId: id,
      title: journal.title,
      status: record.status,
      completedAt: record.completedAt?.toISOString() ?? null,
      completedByName: record.completedByName,
    },
  });
  return NextResponse.json({ ok: true });
}
