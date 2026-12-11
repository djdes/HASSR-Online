import { NextResponse } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { invoiceFilename, invoiceVariantFilename } from "@/lib/invoices/build";
import { renderInvoice } from "@/lib/invoices/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — PDF счёта клиента для панели платформы (раздел «Оплаты»): у
 * `/api/payments/invoice/[id]/pdf` доступ только у владельца организации и
 * суперадмина, а счёт из карточки выставляет и бухгалтерия.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; orderId: string }> }) {
  await requireRoot();
  const { id, orderId } = await params;
  const order = Number(orderId);
  if (!Number.isInteger(order) || order <= 0) return NextResponse.json({ error: "Счёт не найден" }, { status: 404 });
  // `?plain=1` — без факсимиле и печати.
  const search = new URL(request.url).searchParams;
  const plain = search.get("plain") === "1";
  // `?branded=1` — на фирменном бланке СЕТАП (шапка с реквизитами и подвал).
  const branded = search.get("branded") === "1";
  const rendered = await renderInvoice(order, { plain, branded });
  if (!rendered || rendered.order.organizationId !== id) return NextResponse.json({ error: "Счёт не найден" }, { status: 404 });
  const base = invoiceFilename(String(order));
  const name = invoiceVariantFilename(base, { plain, branded });
  return new Response(new Uint8Array(rendered.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`,
      "Cache-Control": "no-store",
    },
  });
}
