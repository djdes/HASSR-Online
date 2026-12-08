import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { OWN_JOURNAL_KIND } from "@/lib/own-journals";
import { OWN_JOURNAL_NOT_FOUND, loadArchivedOwnJournal, requireOwnJournalAccess } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST — вернуть журнал из архива. Записи и расписание хранились вместе с ним и
 * возвращаются сразу. Нужна возможность тарифа: вернуть журнал — то же, что
 * завести его. Руководитель точки возвращает только журнал, который целиком на
 * его точках, — так же, как убирает в архив.
 */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:restore" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const journal = await loadArchivedOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  const result = await db.checklistTemplate.updateMany({
    where: { id, organizationId: auth.organizationId, kind: OWN_JOURNAL_KIND, archived: true },
    data: { archived: false },
  });
  if (!result.count) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "own_journal.restore",
    entity: "ChecklistTemplate",
    entityId: id,
    details: { title: journal.title },
  });
  return NextResponse.json({ ok: true });
}
