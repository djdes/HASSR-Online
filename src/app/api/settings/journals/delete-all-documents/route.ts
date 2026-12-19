import { NextResponse } from "next/server";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { db } from "@/lib/db";
import { destructiveOpsRateLimiter } from "@/lib/rate-limit";
import { snapshotBeforeDelete } from "@/lib/journal-versions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — preflight: считает что именно удалится. UI вызывает перед
 * показом prompt'а, чтобы юзер видел количество в подтверждении.
 */
export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Удалить все документы организации — «Администратору» (этап 3, AC16):
  // страница «Ответственных» открыта и заведующему, кнопка — нет.
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно администратору" }, { status: 403 });
  }
  const organizationId = getActiveOrgId(session);
  const [docCount, entryCount] = await Promise.all([
    db.journalDocument.count({ where: { organizationId } }),
    db.journalDocumentEntry.count({
      where: { document: { organizationId } },
    }),
  ]);
  return NextResponse.json({ docCount, entryCount });
}

/**
 * POST /api/settings/journals/delete-all-documents
 *
 * Жёсткое удаление ВСЕХ JournalDocument'ов организации (и их entries
 * через cascade в schema). Опасная операция:
 *   • Удаляет всю историю заполнения журналов
 *   • Не оставляет даже closed-документы для compliance-выгрузок
 *   • Восстановимо 30 дней: перед удалением каждый документ сохраняется
 *     версией «Перед удалением» (Резервные копии, 2026-12-15); не
 *     сохранилась хоть одна — ничего не удаляется
 *
 * Используется только когда орга реально хочет начать с нуля
 * (потестировали, насоздали мусор, надо вычистить). UI требует
 * подтверждения вводом «УДАЛИТЬ» в client'е.
 *
 * Связанные TasksFlowTaskLink тоже удаляются — они каскадятся через
 * journalDocumentId FK с onDelete: SetNull, поэтому отдельно их
 * убирать не нужно (они станут osnubled и просто не будут показываться
 * в bulk-assign).
 *
 * AuditLog пишется (action='journal.delete_all_documents').
 */
export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Удалить все документы организации — «Администратору» (этап 3, AC16):
  // страница «Ответственных» открыта и заведующему, кнопка — нет.
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно администратору" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const confirmation = (body as { confirmation?: unknown } | null)?.confirmation;
  if (confirmation !== "УДАЛИТЬ") {
    return NextResponse.json(
      {
        error:
          "Для подтверждения передайте { confirmation: 'УДАЛИТЬ' } в body",
      },
      { status: 400 }
    );
  }

  const organizationId = getActiveOrgId(session);
  // Rate-limit: 2 раза в час на org. Hard-delete необратим — этого
  // достаточно чтобы блокировать случайный двойной клик / автоматизацию.
  if (!destructiveOpsRateLimiter.consume(`delete-all:${organizationId}`)) {
    const ms = destructiveOpsRateLimiter.remainingMs(
      `delete-all:${organizationId}`
    );
    return NextResponse.json(
      {
        error: `Лимит на удаление: 2 раза в час. Следующая попытка через ${Math.ceil(ms / 60_000)} мин.`,
      },
      { status: 429 }
    );
  }

  // Считаем сколько документов и entries удалится — для аудита и UI.
  const [docCount, entryCount] = await Promise.all([
    db.journalDocument.count({ where: { organizationId } }),
    db.journalDocumentEntry.count({
      where: { document: { organizationId } },
    }),
  ]);

  if (docCount === 0) {
    return NextResponse.json({
      ok: true,
      deletedDocuments: 0,
      deletedEntries: 0,
      message: "У организации нет документов",
    });
  }

  // Версия каждого документа — до удаления; иначе удаление необратимо.
  const documents = await db.journalDocument.findMany({ where: { organizationId }, select: { id: true } });
  const saved = await snapshotBeforeDelete({
    organizationId,
    documentIds: documents.map((doc) => doc.id),
    actor: { id: session.user.id, name: session.user.name ?? session.user.email ?? null },
  });
  if (!saved) {
    return NextResponse.json(
      { error: "Не удалось сохранить резервные копии документов — удаление отменено. Попробуйте ещё раз." },
      { status: 500 }
    );
  }

  // Cascade в schema — entries удалятся вместе с документами. Только те,
  // что сохранены: документ, созданный за это время, не трогаем.
  const result = await db.journalDocument.deleteMany({
    where: { organizationId, id: { in: documents.map((doc) => doc.id) } },
  });

  await db.auditLog.create({
    data: {
      organizationId,
      userId: session.user.id,
      userName: session.user.name ?? session.user.email ?? null,
      action: "journal.delete_all_documents",
      entity: "JournalDocument",
      entityId: organizationId,
      details: {
        deletedDocuments: result.count,
        approxEntries: entryCount,
      },
    },
  });

  return NextResponse.json({
    ok: true,
    deletedDocuments: result.count,
    deletedEntries: entryCount,
  });
}
