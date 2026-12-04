import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import {
  findJournalMercuryDocument,
  journalMercuryAccess,
  journalNotFound,
} from "@/lib/mercury/journal-load-access.server";
import { JournalLoadError, journalLoadErrorStatus, refreshMercuryForPoint } from "@/lib/mercury/journal-load.server";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = z.object({ documentId: z.string().min(1).max(64) });

/**
 * POST /api/mercury/refresh  { documentId }
 *
 * «Обновить» в окне загрузки журнала приёмки: спросить Меркурий сейчас, не
 * дожидаясь опроса раз в 10 минут. Отвечает, успел ли Меркурий ответить
 * (`done`), и причину, если чтение не удалось (`lastSyncError`).
 *
 * Вне `/api/journal-documents/…` намеренно: журнал этот запрос не меняет, и
 * страница документа не должна считать его своей записью.
 */
export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Не указан журнал", code: "invalid" }, { status: 400 });
  }
  // Точку журнала проверяет маршрут, как в `journal-documents/[id]`.
  const found = await findJournalMercuryDocument(session, parsed.data.documentId);
  if (!found || !(await canSeeDocumentPoint(session, found.document.buildingId))) return journalNotFound();
  const guard = await journalMercuryAccess(session, found, "mercury.refresh");
  if (!guard.ok) return guard.response;
  if (!guard.access.integration?.enabled) {
    return NextResponse.json({ error: "Меркурий не подключён", code: "not_connected" }, { status: 409 });
  }
  try {
    const result = await refreshMercuryForPoint({
      organizationId: guard.access.organizationId,
      buildingId: guard.access.document.buildingId,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof JournalLoadError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: journalLoadErrorStatus(error.code) });
    }
    console.error("[mercury] refresh failed", error);
    return NextResponse.json({ error: "Не удалось спросить Меркурий", code: "refresh_failed" }, { status: 502 });
  }
}
