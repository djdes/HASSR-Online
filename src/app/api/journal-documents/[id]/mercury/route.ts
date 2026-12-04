import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { groupIntoWaybills } from "@/lib/mercury/journal-load";
import {
  canWithdrawFromJournal,
  findJournalMercuryDocument,
  journalMercuryAccess,
  journalNotFound,
} from "@/lib/mercury/journal-load-access.server";
import {
  JournalLoadError,
  journalLoadErrorStatus,
  listLoadableVetDocuments,
  loadVetDocumentsIntoJournal,
} from "@/lib/mercury/journal-load.server";
import { isDemoMode, resolveTransportMode } from "@/lib/mercury/transport";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/journal-documents/[id]/mercury
 *
 * Окно «Загрузка из Меркурия» в журнале приёмки (спека
 * mercury-journal-load-2026-12-04): ВСД точки документа, которые ещё не в
 * журнале, по накладным, и состояние обмена с Меркурием.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  const found = await findJournalMercuryDocument(session, id);
  if (!found || !(await canSeeDocumentPoint(session, found.document.buildingId))) return journalNotFound();
  const guard = await journalMercuryAccess(session, found, "mercury.journal_list");
  if (!guard.ok) return guard.response;
  const { access } = guard;
  const connected = Boolean(access.integration?.enabled);
  const vsds = connected
    ? await listLoadableVetDocuments({ organizationId: access.organizationId, document: access.document })
    : [];
  return NextResponse.json({
    connected,
    canWithdraw: canWithdrawFromJournal(access),
    isManagement: access.isManagement,
    lastSyncAt: access.integration?.lastSyncAt?.toISOString() ?? null,
    lastSyncError: access.integration?.lastSyncError ?? null,
    // Учебные ВСД мока — окно говорит об этом прямо, как «Входящие ВСД».
    demo: isDemoMode(resolveTransportMode({})),
    waybills: groupIntoWaybills(vsds, new Date()),
  });
}

const twoDigits = z.string().regex(/^(\d{2})?$/);

const checkSchema = z.object({
  decision: z.enum(["accept", "reject"]),
  transportOk: z.boolean(),
  documentsOk: z.boolean(),
  packagingOk: z.boolean(),
  organolepticOk: z.boolean(),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  deliveryHour: twoDigits.optional(),
  deliveryMinute: twoDigits.optional(),
  productTemperature: z.string().max(20).optional(),
  reason: z.string().max(1000).optional(),
});

const bodySchema = z.object({
  items: z
    .array(
      z
        .object({
          vetDocumentId: z.string().min(1).max(64),
          /** Окно загрузки: проверка при приёмке. */
          check: checkSchema.optional(),
          /** Окно строки: строка, которую собрал человек по ВСД. */
          row: z.record(z.string(), z.unknown()).optional(),
        })
        .refine((item) => Number(Boolean(item.check)) + Number(Boolean(item.row)) === 1, {
          message: "Нужна проверка или строка",
        }),
    )
    .min(1)
    .max(50),
  /** «Погасить ВСД в Меркурии»: учитывается только у руководства. */
  withdraw: z.boolean().optional(),
});

/**
 * POST /api/journal-documents/[id]/mercury
 *
 * Внести ВСД строками в ЭТОТ журнал. Загружает любой, кто пишет в журнал;
 * гашение — только руководство и не в режиме «Только читать».
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  const found = await findJournalMercuryDocument(session, id);
  if (!found || !(await canSeeDocumentPoint(session, found.document.buildingId))) return journalNotFound();
  const guard = await journalMercuryAccess(session, found, "mercury.journal_load");
  if (!guard.ok) return guard.response;
  const { access } = guard;
  if (access.document.status !== "active") {
    return NextResponse.json({ error: "Журнал закрыт", code: "document_closed" }, { status: 409 });
  }
  if (!access.integration?.enabled) {
    return NextResponse.json({ error: "Меркурий не подключён", code: "not_connected" }, { status: 409 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте поля приёмки", code: "invalid", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const withdraw = parsed.data.withdraw === true && canWithdrawFromJournal(access);
  try {
    const outcome = await loadVetDocumentsIntoJournal({
      organizationId: access.organizationId,
      documentId: access.document.id,
      actor: { id: session.user.id, name: session.user.name ?? null },
      items: parsed.data.items,
      withdraw,
    });
    return NextResponse.json({ ok: true, loaded: outcome.loaded, queued: outcome.queued, withdrawn: withdraw });
  } catch (error) {
    if (error instanceof JournalLoadError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: journalLoadErrorStatus(error.code) });
    }
    throw error;
  }
}
