import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { checklistDefinitionSchema, type ChecklistDefinition } from "@/lib/custom-checklists";
import { validateChecklistReferenceFiles } from "@/lib/custom-checklist-files.server";
import {
  CHECKLIST_KIND,
  OWN_JOURNAL_KIND,
  emptyJournalDefinition,
  journalDefinitionFromChecklist,
  ownJournalSheetSchema,
  storedOwnJournalSheet,
} from "@/lib/own-journals";
import {
  OWN_JOURNAL_NOT_FOUND,
  listOwnJournals,
  loadOwnJournal,
  ownJournalPointChoices,
  ownJournalsUnlocked,
  requireOwnJournalAccess,
  resolveOwnJournalPoints,
  resolveOwnJournalPositions,
} from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const title = z.string().trim().min(1).max(200);
const createSchema = z
  .object({
    title,
    /** У копии листа в запросе нет: он берётся у исходного журнала. */
    sheet: ownJournalSheetSchema.optional(),
    start: z.discriminatedUnion("mode", [
      // Названия первого раздела и критерия приходят на языке человека.
      z.object({ mode: z.literal("blank"), sectionTitle: title, questionTitle: title }).strict(),
      z.object({ mode: z.literal("checklist"), templateId: z.string().min(1).max(100) }).strict(),
      z.object({ mode: z.literal("definition"), definition: checklistDefinitionSchema }).strict(),
      // Копия своего журнала: та же структура и лист (с «Кто заполняет» и «Показывать проверяющим»), без записей и расписания.
      z.object({ mode: z.literal("journal"), journalId: z.string().min(1).max(100) }).strict(),
    ]),
  })
  .strict()
  .refine((value) => value.start.mode === "journal" || value.sheet !== undefined, { message: "Укажите вид листа", path: ["sheet"] });

/** GET /api/journals/own — свои журналы организации в области человека. */
export async function GET() {
  const auth = await requireOwnJournalAccess("read");
  if (!auth.ok) return auth.response;
  const [journals, unlocked] = await Promise.all([listOwnJournals(auth.session, auth.organizationId), ownJournalsUnlocked(auth.organizationId)]);
  return NextResponse.json({ journals, canManage: auth.canManage, unlocked }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * POST /api/journals/own — новый журнал: с нуля, из чек-листа организации, из
 * разобранного файла (или готового шаблона мастера) либо копия своего журнала.
 * Структура приводится к двум уровням «раздел → критерий».
 */
export async function POST(request: Request) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:create" });
  if (!auth.ok) return auth.response;
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Проверьте журнал" }, { status: 400 });
  const { start } = parsed.data;
  let sheet = parsed.data.sheet ?? ownJournalSheetSchema.parse({});

  let source: ChecklistDefinition;
  if (start.mode === "journal") {
    const origin = await loadOwnJournal(auth.session, auth.organizationId, start.journalId);
    const definition = origin ? checklistDefinitionSchema.safeParse(origin.definition) : null;
    if (!origin || !definition?.success) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
    source = definition.data;
    // Копия ведётся там же, где исходный журнал, но только на точках самого человека.
    const mine = new Set((await ownJournalPointChoices(auth.session)).map((point) => point.id));
    sheet = { ...origin.sheet, buildingIds: origin.sheet.buildingIds.filter((id) => mine.has(id)) };
  } else if (start.mode === "blank") {
    source = emptyJournalDefinition(randomUUID, { section: start.sectionTitle, question: start.questionTitle });
  } else if (start.mode === "checklist") {
    const template = await db.checklistTemplate.findFirst({
      where: { id: start.templateId, organizationId: auth.organizationId, archived: false, kind: CHECKLIST_KIND },
      select: { definition: true },
    });
    const definition = template ? checklistDefinitionSchema.safeParse(template.definition) : null;
    if (!definition?.success) return NextResponse.json({ error: "Чек-лист не найден" }, { status: 404 });
    source = journalDefinitionFromChecklist(definition.data, randomUUID);
  } else {
    source = journalDefinitionFromChecklist(start.definition, randomUUID);
  }
  const definition = checklistDefinitionSchema.safeParse(source);
  if (!definition.success) return NextResponse.json({ error: definition.error.issues[0]?.message || "Проверьте журнал" }, { status: 400 });

  const points = await resolveOwnJournalPoints(auth.session, auth.organizationId, sheet.buildingIds);
  if (!points.ok) return NextResponse.json({ error: points.error }, { status: 403 });
  const positionIds = await resolveOwnJournalPositions(auth.organizationId, sheet.positionIds);

  const journal = await db.$transaction(async (tx) => {
    if (!(await validateChecklistReferenceFiles(tx, auth.organizationId, auth.session.user.id, definition.data))) return null;
    const created = await tx.checklistTemplate.create({
      data: {
        organizationId: auth.organizationId,
        title: parsed.data.title,
        definition: JSON.parse(JSON.stringify(definition.data)) as Prisma.InputJsonValue,
        kind: OWN_JOURNAL_KIND,
        sheet: storedOwnJournalSheet({ ...sheet, buildingIds: points.buildingIds, positionIds }),
      },
      select: { id: true, title: true },
    });
    await validateChecklistReferenceFiles(tx, auth.organizationId, auth.session.user.id, definition.data, created.id);
    return created;
  });
  if (!journal) return NextResponse.json({ error: "Файл-пример недоступен. Загрузите его в этой организации." }, { status: 400 });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.create",
    entity: "ChecklistTemplate",
    entityId: journal.id,
    details: { title: journal.title, start: start.mode, form: sheet.form, ...(start.mode === "journal" ? { sourceId: start.journalId } : {}) },
  });
  return NextResponse.json({ id: journal.id }, { status: 201 });
}
