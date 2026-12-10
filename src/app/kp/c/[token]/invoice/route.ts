import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { invoiceFilename } from "@/lib/invoices/build";
import { renderInvoice } from "@/lib/invoices/service";
import { loadProposalLink } from "@/lib/proposal/link.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — PDF счёта, выставленного по «Принять предложение» (2026-12-10), по
 * той же подписанной ссылке КП: только счёт этой ссылки. Ссылка отключена,
 * КП не принято или счёт отменён — 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await loadProposalLink(token);
  const row = link ? await db.clientProposalLink.findUnique({ where: { id: link.id }, select: { acceptedOrderId: true } }) : null;
  const orderId = row?.acceptedOrderId ?? null;
  const rendered = orderId ? await renderInvoice(orderId) : null;
  if (!link || !orderId || !rendered || rendered.order.organizationId !== link.organizationId || rendered.order.status === "cancelled") {
    return NextResponse.json({ error: "Счёт не найден" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const name = invoiceFilename(String(orderId));
  return new Response(new Uint8Array(rendered.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`,
      "Cache-Control": "no-store",
    },
  });
}
