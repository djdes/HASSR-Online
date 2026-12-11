import { NextResponse } from "next/server";

import { readLegalImage, readPlatformRequisites } from "@/lib/closing-documents/requisites";
import { loadProposalLink } from "@/lib/proposal/link.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — факсимиле руководителя для письма КП «Email» (2026-12-11): почта не
 * показывает `data:`-картинки, а постоянный открытый адрес подписи не нужен —
 * отдаём только по действующей ссылке КП. Ссылки нет или факсимиле не
 * загружено в реквизиты — 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await loadProposalLink(token);
  const requisites = link ? await readPlatformRequisites().catch(() => null) : null;
  const png = requisites ? await readLegalImage("facsimile", requisites).catch(() => null) : null;
  if (!link || !png) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" },
  });
}
