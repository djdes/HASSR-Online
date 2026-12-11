import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { deliverableEmail } from "@/lib/client-documents";
import { issueClientInvoice } from "@/lib/client-documents.server";
import { MAX_POINTS } from "@/lib/tariff-plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  tier: z.enum(["standard", "premium", "vip"]),
  cycle: z.enum(["month", "year"]),
  points: z.number().int().min(1).max(MAX_POINTS).default(1),
  promoCode: z.string().trim().max(64).nullish().transform((value) => value || null),
  payerEmail: z.string().trim().max(254).nullish().transform((value) => value || null),
  /** По индивидуальным ценам последнего КП: цены сервер берёт сам, из браузера — только флаг. */
  individual: z.boolean().default(false),
  /** Галочка «Списать с баланса»: сколько есть — сразу, на остаток счёт. */
  useBalance: z.boolean().default(false),
});

/**
 * POST /api/root/organizations/[id]/invoices — выставить клиенту счёт по
 * безналу (тот же путь, что кнопка «Счёт для юрлица» в кабинете клиента):
 * pending-заказ, сумма по тарифу и текущей подписке. Раздел «Оплаты».
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const result = await issueClientInvoice({
    organizationId: id,
    tier: parsed.data.tier,
    cycle: parsed.data.cycle,
    points: parsed.data.points,
    promoCode: parsed.data.individual ? null : parsed.data.promoCode,
    payerEmail: deliverableEmail(parsed.data.payerEmail),
    issuedByUserId: session.user.id,
    individual: parsed.data.individual,
    useBalance: parsed.data.useBalance,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  await recordAuditLog({
    request,
    session,
    organizationId: id,
    action: "client_invoice.issue",
    entity: "PaymentOrder",
    entityId: String(result.order.id),
    details: {
      tariffKey: result.order.tariffKey,
      points: result.order.points,
      amountRub: Number(result.order.amountRub),
      pointsSpent: result.order.pointsSpent,
      paid: result.paid === true,
      created: result.created,
      individual: parsed.data.individual,
      individualPriceRub: result.individualPriceRub,
    },
  });
  return NextResponse.json({
    orderId: result.order.id,
    amountRub: Number(result.order.amountRub),
    fromBalanceRub: result.order.pointsSpent,
    paid: result.paid === true,
    created: result.created,
    description: result.order.description,
    pdfUrl: `/api/root/organizations/${id}/invoices/${result.order.id}/pdf`,
  });
}
