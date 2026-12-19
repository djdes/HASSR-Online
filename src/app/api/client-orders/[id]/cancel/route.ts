import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { getActiveOrgId, isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { cancelPendingOrder } from "@/lib/client-orders/orders.server";
import { canAdministerOrganizationDirectly } from "@/lib/role-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/client-orders/[id]/cancel — клиент отменяет свой заказ «Ждёт
 * оплаты» («Заказы» в кабинете): счёт аннулируется, списанное с баланса —
 * обратно. Оплаченный заказ так не отменить — только через поддержку.
 *
 * Этап 3: отменяет «Администратор» без партнёра и не ROOT «под видом» — то
 * же правило у кнопки «Отменить» на странице «Заказы».
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireAuth();
  if (!canAdministerOrganizationDirectly(session.user) || isImpersonating(session)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const { id: raw } = await ctx.params;
  const orderId = Number.parseInt(raw, 10);
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  const organizationId = getActiveOrgId(session);
  const cancelled = await cancelPendingOrder(orderId, { organizationId, reason: "отменён клиентом" });
  if (!cancelled) return NextResponse.json({ error: "Отменить можно только заказ, который ждёт оплаты" }, { status: 409 });
  await recordAuditLog({
    organizationId,
    session,
    request,
    action: "client_order.cancel",
    entity: "PaymentOrder",
    entityId: String(orderId),
  });
  return NextResponse.json({ ok: true, orderId });
}
