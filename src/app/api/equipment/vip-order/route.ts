import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { clientIp } from "@/lib/client-ip";
import { serviceRequestRateLimiter } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit-log";
import { createServiceRequest } from "@/lib/services/requests";
import { describeVipKitOrder, normalizeVipKitOrder, vipKitAddonsTotal } from "@/lib/vip-kit";
import { hasVipEquipment } from "@/lib/vip-equipment.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/equipment/vip-order — докупка оборудования ВИП с доставкой СДЭК
 * (страница «Оборудование», 2026-12-17).
 *
 * Сумма — по прайсу `VIP_KIT_ADDONS` на сервере (доставка и настройка уже в
 * цене). Заказ — заявка `vip-equipment` в ROOT → «Заявки на услуги» и счёт
 * (`PaymentOrder`), по галочке — с баланса. Накладную СДЭК оформляет менеджер.
 */

const Schema = z.object({
  items: z.record(z.string(), z.unknown()),
  delivery: z.object({
    mode: z.enum(["pvz", "door"]),
    city: z.string().trim().min(2, "Укажите город").max(160),
    cityCode: z.number().int().positive().nullable().optional(),
    pointCode: z.string().trim().max(40).nullable().optional(),
    pointAddress: z.string().trim().max(300).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
  }),
  contactName: z.string().trim().min(2, "Укажите имя").max(120),
  contactPhone: z.string().trim().min(6, "Укажите телефон").max(32),
  comment: z.string().trim().max(2000).optional().or(z.literal("")),
  payFromBalance: z.boolean().optional(),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const { session } = auth;
  if (!hasFullWorkspaceAccess(session.user)) {
    return NextResponse.json({ error: "Заказать оборудование может руководитель" }, { status: 403 });
  }
  const ip = clientIp(request) ?? "unknown";
  if (!serviceRequestRateLimiter.consume(`vip-equipment:${ip}`)) {
    return NextResponse.json({ error: "Слишком много заказов. Попробуйте позже" }, { status: 429 });
  }
  const organizationId = getActiveOrgId(session);
  if (!(await hasVipEquipment(organizationId))) {
    return NextResponse.json({ error: "Докупка оборудования — в тарифе «ВИП»", payUrl: "/settings/subscription" }, { status: 402 });
  }

  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  }
  const items = normalizeVipKitOrder(parsed.data.items);
  const total = vipKitAddonsTotal(items);
  if (total <= 0) return NextResponse.json({ error: "Выберите оборудование" }, { status: 400 });

  const { delivery } = parsed.data;
  if (delivery.mode === "pvz" && !delivery.pointCode && !delivery.pointAddress) {
    return NextResponse.json({ error: "Выберите пункт выдачи СДЭК" }, { status: 400 });
  }
  if (delivery.mode === "door" && !delivery.address) {
    return NextResponse.json({ error: "Укажите адрес доставки" }, { status: 400 });
  }

  const city = `${delivery.city}${delivery.cityCode ? ` (код СДЭК ${delivery.cityCode})` : ""}`;
  const deliveryLine =
    delivery.mode === "pvz"
      ? `СДЭК, пункт выдачи: ${city}, ${[delivery.pointCode, delivery.pointAddress].filter(Boolean).join(" — ")}`
      : `СДЭК, курьером до двери: ${city}, ${delivery.address}`;
  const comment = [
    deliveryLine,
    "Состав (настройка и доставка в цене):",
    ...describeVipKitOrder(items).map((line) => `• ${line}`),
    `Итого: ${total.toLocaleString("ru-RU")} ₽`,
    parsed.data.comment ? `Комментарий: ${parsed.data.comment}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  try {
    const result = await createServiceRequest({
      request,
      service: {
        key: "vip-equipment",
        title: "Оборудование ВИП с доставкой СДЭК",
        summary: describeVipKitOrder(items).join("; "),
        description: "Докупка из кабинета, тариф «ВИП».",
        priceRub: total,
        priceFrom: false,
        unit: null,
        category: "setup",
        active: true,
        sort: 0,
      },
      organizationId,
      organizationName: org?.name ?? null,
      userId: session.user.id,
      userEmail: session.user.email ?? null,
      contactName: parsed.data.contactName,
      contactPhone: parsed.data.contactPhone,
      contactEmail: session.user.email ?? null,
      comment,
      source: "app",
      payFromBalance: Boolean(parsed.data.payFromBalance),
      canSpend: true,
    });
    await recordAuditLog({
      request,
      session,
      organizationId,
      action: "equipment.vip-order",
      entity: "ServiceRequest",
      entityId: result.id,
      details: { items, totalRub: total, delivery },
    });
    console.info("[equipment] vip order", { organizationId, requestId: result.id, totalRub: total, orderId: result.orderId });
    return NextResponse.json({
      ok: true,
      id: result.id,
      orderId: result.orderId,
      paidRub: result.paidRub,
      toInvoiceRub: result.toInvoiceRub,
      orderError: result.orderError,
      pdfUrl: result.orderId && result.toInvoiceRub > 0 ? `/api/payments/invoice/${result.orderId}/pdf` : null,
    });
  } catch (error) {
    console.error("[equipment] vip order failed", error);
    return NextResponse.json({ error: "Не удалось оформить заказ. Попробуйте ещё раз" }, { status: 500 });
  }
}
