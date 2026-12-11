import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { markServiceOrderDone } from "@/lib/client-orders/orders.server";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST — заказ на услугу выполнен (/root/orders): статус «Выполнен», заявка — done. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id: raw } = await ctx.params;
  const orderId = Number.parseInt(raw, 10);
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  const done = await markServiceOrderDone(orderId);
  if (!done) return NextResponse.json({ error: "Выполненным можно отметить только оплаченный заказ на услугу" }, { status: 409 });
  const order = await db.paymentOrder.findUnique({ where: { id: orderId }, select: { organizationId: true } });
  await recordAuditLog({
    organizationId: order?.organizationId ?? "platform",
    session,
    request,
    action: "client_order.done",
    entity: "PaymentOrder",
    entityId: String(orderId),
  });
  return NextResponse.json({ ok: true, orderId });
}
