import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { checklistInspectionInArea } from "@/lib/custom-checklists.server";
import { OWN_JOURNAL_NOT_FOUND, loadOwnJournal, requireOwnJournalAccess } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; recordId: string }> };

/**
 * DELETE /api/journals/own/[id]/records/[recordId] — убрать ошибочную запись с
 * листа. Только тот, кто ведёт журналы (`journals.manage`); кто и что удалил —
 * в журнале действий. Запись исправить нельзя: её удаляют и заполняют заново.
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
    return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });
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
