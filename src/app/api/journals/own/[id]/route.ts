import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { checklistDefinitionSchema } from "@/lib/custom-checklists";
import { validateChecklistReferenceFiles } from "@/lib/custom-checklist-files.server";
import { OWN_JOURNAL_FORMS, OWN_JOURNAL_KIND, isJournalDefinition, storedOwnJournalSheet } from "@/lib/own-journals";
import {
  OWN_JOURNAL_NOT_FOUND,
  loadOwnJournal,
  ownJournalWhollyMine,
  ownJournalsUnlocked,
  requireOwnJournalAccess,
  resolveOwnJournalPoints,
  resolveOwnJournalPositions,
} from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    definition: checklistDefinitionSchema,
    sheet: z
      .object({
        form: z.enum(OWN_JOURNAL_FORMS),
        frequency: z.string().trim().max(200),
        /** Без поля — точки не меняются. */
        buildingIds: z.array(z.string().min(1).max(100)).max(500).optional(),
        /** «Оценивать в баллах». Без поля — настройка не меняется. */
        scoring: z.boolean().optional(),
        /** «Кто заполняет»: должности, пусто — все с доступом. Без поля — не меняется. */
        positionIds: z.array(z.string().min(1).max(100)).max(200).optional(),
        /** «Показывать проверяющим». Без поля — не меняется. */
        inspector: z.boolean().optional(),
      })
      .strict(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("read");
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const [journal, unlocked] = await Promise.all([loadOwnJournal(auth.session, auth.organizationId, id), ownJournalsUnlocked(auth.organizationId)]);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  return NextResponse.json({ journal, canManage: auth.canManage, unlocked }, { headers: { "Cache-Control": "private, no-store" } });
}

/** PATCH — сохранить название, структуру и лист. Чужая правка (другая версия) — 409, не затирается. */
export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:edit" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Проверьте журнал" }, { status: 400 });
  const { version, definition, sheet } = parsed.data;
  if (!isJournalDefinition(definition)) return NextResponse.json({ error: "В журнале у раздела один список критериев" }, { status: 400 });
  const current = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!current) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });

  let buildingIds = current.sheet.buildingIds;
  if (sheet.buildingIds) {
    const points = await resolveOwnJournalPoints(auth.session, auth.organizationId, sheet.buildingIds, current.sheet.buildingIds);
    if (!points.ok) return NextResponse.json({ error: points.error }, { status: 403 });
    buildingIds = points.buildingIds;
  }
  const scoring = sheet.scoring ?? current.sheet.scoring;
  const inspector = sheet.inspector ?? current.sheet.inspector;
  // Должность, которой в справочнике больше нет, из «Кто заполняет» уходит при сохранении.
  const positionIds = await resolveOwnJournalPositions(auth.organizationId, sheet.positionIds ?? current.sheet.positionIds);
  const outcome = await db.$transaction(async (tx) => {
    if (!(await validateChecklistReferenceFiles(tx, auth.organizationId, auth.session.user.id, definition))) {
      return { error: "Файл-пример недоступен. Загрузите его в этой организации.", status: 400 };
    }
    const updated = await tx.checklistTemplate.updateMany({
      where: { id, organizationId: auth.organizationId, archived: false, kind: OWN_JOURNAL_KIND, version },
      data: {
        title: parsed.data.title,
        definition: JSON.parse(JSON.stringify(definition)) as Prisma.InputJsonValue,
        sheet: storedOwnJournalSheet({ form: sheet.form, frequency: sheet.frequency, buildingIds, scoring, positionIds, inspector }),
        version: { increment: 1 },
      },
    });
    if (!updated.count) return { error: "Журнал изменили в другой вкладке. Обновите страницу.", status: 409 };
    await validateChecklistReferenceFiles(tx, auth.organizationId, auth.session.user.id, definition, id);
    return { version: version + 1 };
  });
  if ("error" in outcome) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.edit",
    entity: "ChecklistTemplate",
    entityId: id,
    details: { title: parsed.data.title, version: outcome.version, form: sheet.form, positions: positionIds.length, inspector: inspector !== false },
  });
  return NextResponse.json({ ok: true, version: outcome.version, buildingIds, positionIds });
}

/**
 * DELETE — в архив; записи остаются в базе. Тариф не проверяется: убрать лишний
 * журнал можно и на бесплатном. Руководитель точки архивирует только журнал,
 * который целиком на его точках.
 */
export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage");
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const journal = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  const [within] = await ownJournalWhollyMine(auth.session, auth.organizationId, [journal.sheet]);
  if (!within) return NextResponse.json({ error: "Журнал ведётся и на других точках — уберите его со своей точки" }, { status: 403 });
  const result = await db.checklistTemplate.updateMany({
    where: { id, organizationId: auth.organizationId, kind: OWN_JOURNAL_KIND, archived: false },
    data: { archived: true },
  });
  if (!result.count) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.archive",
    entity: "ChecklistTemplate",
    entityId: id,
    details: { title: journal.title },
  });
  return NextResponse.json({ ok: true });
}
