import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { deliverableEmail } from "@/lib/client-documents";
import { issueClientServiceInvoice } from "@/lib/client-documents.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  title: z.string().trim().min(3, "Укажите, за что счёт").max(300, "Не длиннее 300 знаков"),
  qty: z.number().positive().max(100000).default(1),
  unit: z.string().trim().max(20).default("усл. ед."),
  priceRub: z.number().positive("Укажите цену").max(100_000_000),
  /** Скидка процентом от суммы строки или суммой в рублях (тогда процент не нужен). */
  discountPercent: z.number().min(0).max(99).default(0),
  discountRub: z.number().min(0).max(100_000_000).default(0),
  payerEmail: z.string().trim().max(254).nullish().transform((value) => value || null),
  /** Галочка «Списать с баланса»: сколько есть — сразу, на остаток счёт. */
  useBalance: z.boolean().default(false),
  /** Заявка из каталога, по которой выставляется заказ. */
  serviceRequestId: z.string().trim().max(64).nullish(),
});

/**
 * POST /api/root/organizations/[id]/invoices/service — заказ на услугу
 * (настройка ПО и т. п.): строка, количество, цена и скидка из окна «Счёт».
 * С галочкой «Списать с баланса» — сколько есть сразу, на остаток счёт;
 * хватает на всё — заказ оплачен (`paid`), счёта нет.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const { payerEmail, discountRub, useBalance, serviceRequestId, ...rest } = parsed.data;
  const line = discountRub > 0 ? { ...rest, discountPercent: 0, discountRub } : rest;
  const result = await issueClientServiceInvoice({
    organizationId: id,
    line: { ...line, unit: line.unit || "усл. ед." },
    payerEmail: deliverableEmail(payerEmail),
    issuedByUserId: session.user.id,
    useBalance,
    serviceRequestId: serviceRequestId ?? null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  await recordAuditLog({
    request,
    session,
    organizationId: id,
    action: "client_invoice.issue",
    entity: "PaymentOrder",
    entityId: String(result.order.id),
    details: { tariffKey: result.order.tariffKey, amountRub: Number(result.order.amountRub), pointsSpent: result.order.pointsSpent, paid: result.paid === true, created: result.created, service: line },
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
