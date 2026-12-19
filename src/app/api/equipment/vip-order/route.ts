import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganizationDirectly } from "@/lib/role-access";
import { clientIp } from "@/lib/client-ip";
import { serviceRequestRateLimiter } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit-log";
import { createServiceRequest } from "@/lib/services/requests";
import { describeDelivery, normalizeParcels, type ParcelInput } from "@/lib/equipment-ops";
import { readEquipmentSettings } from "@/lib/equipment-settings.server";
import { createShipments, dispatchShipmentsForRequest } from "@/lib/equipment-shipments.server";
import { createPendingRentals } from "@/lib/equipment-rentals.server";
import { stockCounts } from "@/lib/kit-devices.server";
import { VIP_KIT_ITEMS, VIP_KIT_TITLES, describeVipKitOrder, mergeVipKitOrders, vipKitAddonsTotal } from "@/lib/vip-kit";
import { hasVipEquipment } from "@/lib/vip-equipment.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/equipment/vip-order — докупка или аренда оборудования ВИП с
 * доставкой СДЭК (страница «Оборудование», 2026-12-17; посылки на
 * несколько точек, аренда, цены из панели — 2026-12-18).
 *
 * Сумма — по ценам из настроек (`vip_kit_prices`) на сервере: покупка —
 * разово, аренда — первый месяц. Заказ — заявка `vip-equipment` (или
 * `vip-rental`) в «Заявках на услуги», счёт (`PaymentOrder`), посылки
 * (`EquipmentShipment`). После оплаты накладная СДЭК создаётся сама.
 * Прежний формат `{ items, delivery }` — одна посылка.
 */

const Schema = z.object({
  mode: z.enum(["buy", "rent"]).optional(),
  parcels: z.array(z.unknown()).max(20).optional(),
  items: z.record(z.string(), z.unknown()).optional(),
  delivery: z.record(z.string(), z.unknown()).optional(),
  contactName: z.string().trim().min(2, "Укажите имя").max(120),
  contactPhone: z.string().trim().min(6, "Укажите телефон").max(32),
  comment: z.string().trim().max(2000).optional().or(z.literal("")),
  payFromBalance: z.boolean().optional(),
});

const PARCEL_ERRORS: Record<string, string> = {
  empty: "Выберите оборудование",
  city: "Укажите город",
  point: "Выберите пункт выдачи СДЭК",
  address: "Укажите адрес доставки",
};

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const { session } = auth;
  // Заказ оборудования — покупка организации: «Администратор» без партнёра
  // (этап 3); то же правило у предложения докупить датчики на странице.
  if (!canAdministerOrganizationDirectly(session.user)) {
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
  const rawParcels = parsed.data.parcels ?? [{ items: parsed.data.items, delivery: parsed.data.delivery }];
  const normalized = normalizeParcels(rawParcels);
  if (!normalized.ok) {
    const prefix = rawParcels.length > 1 ? `Посылка ${normalized.error.index + 1}: ` : "";
    return NextResponse.json({ error: `${prefix}${PARCEL_ERRORS[normalized.error.code]}` }, { status: 400 });
  }
  const parcels = await scopeParcels(organizationId, normalized.parcels);
  const mode = parsed.data.mode ?? "buy";
  const settings = await readEquipmentSettings();
  const prices = mode === "rent" ? settings.prices.rent : settings.prices.sale;
  const items = mergeVipKitOrders(parcels.map((parcel) => parcel.items));
  const total = vipKitAddonsTotal(items, prices);
  if (total <= 0) return NextResponse.json({ error: "Выберите оборудование" }, { status: 400 });

  if (settings.ops.stockTracking) {
    const stock = await stockCounts();
    const short = VIP_KIT_ITEMS.filter((id) => (items[id] ?? 0) > stock[id]);
    if (short.length > 0) {
      return NextResponse.json(
        {
          error: `Сейчас на складе меньше, чем в заказе: ${short.map((id) => `${VIP_KIT_TITLES[id]} — ${stock[id]} шт.`).join(", ")}`,
          stock,
        },
        { status: 409 },
      );
    }
  }

  const suffix = mode === "rent" ? " в месяц" : "";
  const comment = [
    mode === "rent" ? "Аренда (первый месяц в счёте, дальше — счёт раз в месяц)" : "Покупка",
    ...parcels.flatMap((parcel, index) => [
      parcels.length > 1 ? `Посылка ${index + 1}:` : null,
      describeDelivery(parcel.delivery),
      ...describeVipKitOrder(parcel.items, prices, suffix).map((line) => `• ${line}`),
    ]),
    `Итого: ${total.toLocaleString("ru-RU")} ₽${suffix}`,
    parsed.data.comment ? `Комментарий: ${parsed.data.comment}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  try {
    const result = await createServiceRequest({
      request,
      service: {
        key: mode === "rent" ? "vip-rental" : "vip-equipment",
        title: mode === "rent" ? "Аренда оборудования ВИП, первый месяц" : "Оборудование ВИП с доставкой СДЭК",
        summary: describeVipKitOrder(items, prices, suffix).join("; "),
        description: mode === "rent" ? "Аренда из кабинета, тариф «ВИП»." : "Докупка из кабинета, тариф «ВИП».",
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
    // Заявка и счёт уже есть (возможно, оплачено с баланса): сбой ниже не
    // должен звать «попробовать ещё раз» — повтор списал бы деньги дважды.
    let fulfilmentError: string | null = null;
    try {
      await db.$transaction(async (tx) => {
        await createShipments(
          {
            organizationId,
            serviceRequestId: result.id,
            kind: mode === "rent" ? "rental" : "order",
            parcels,
            recipientName: parsed.data.contactName,
            recipientPhone: parsed.data.contactPhone,
          },
          tx,
        );
        if (mode === "rent") await createPendingRentals({ organizationId, serviceRequestId: result.id, items, prices }, tx);
      });
      // Оплачено с баланса целиком — заказ закрылся раньше, чем появились посылки.
      if (result.orderId) await dispatchShipmentsForRequest(result.id).catch((error) => console.error("[equipment] dispatch failed", error));
    } catch (error) {
      console.error("[equipment] shipments for request failed", result.id, error);
      fulfilmentError = "Заказ принят, менеджер свяжется с вами, чтобы уточнить доставку";
      await db.serviceRequest
        .update({ where: { id: result.id }, data: { comment: `${comment}
⚠ Посылки не создались автоматически — оформить вручную` } })
        .catch(() => undefined);
    }
    await recordAuditLog({
      request,
      session,
      organizationId,
      action: "equipment.vip-order",
      entity: "ServiceRequest",
      entityId: result.id,
      details: { mode, items, totalRub: total, parcels: parcels.length },
    });
    console.info("[equipment] vip order", { organizationId, requestId: result.id, mode, totalRub: total, orderId: result.orderId });
    return NextResponse.json({
      ok: true,
      id: result.id,
      orderId: result.orderId,
      paidRub: result.paidRub,
      toInvoiceRub: result.toInvoiceRub,
      orderError: result.orderError ?? fulfilmentError,
      pdfUrl: result.orderId && result.toInvoiceRub > 0 ? `/api/payments/invoice/${result.orderId}/pdf` : null,
    });
  } catch (error) {
    console.error("[equipment] vip order failed", error);
    return NextResponse.json({ error: "Не удалось оформить заказ. Попробуйте ещё раз" }, { status: 500 });
  }
}

/** Точки и холодильники — только свои: чужие id молча отбрасываем. */
async function scopeParcels(organizationId: string, parcels: ParcelInput[]): Promise<ParcelInput[]> {
  const buildingIds = parcels.map((parcel) => parcel.buildingId).filter((id): id is string => Boolean(id));
  const equipmentIds = parcels.flatMap((parcel) => parcel.sensorTargets);
  const [buildings, equipment] = await Promise.all([
    buildingIds.length
      ? db.building.findMany({ where: { id: { in: buildingIds }, organizationId }, select: { id: true } })
      : Promise.resolve([]),
    equipmentIds.length
      ? db.equipment.findMany({ where: { id: { in: equipmentIds }, area: { organizationId } }, select: { id: true } })
      : Promise.resolve([]),
  ]);
  const okBuildings = new Set(buildings.map((row) => row.id));
  const okEquipment = new Set(equipment.map((row) => row.id));
  return parcels.map((parcel) => ({
    ...parcel,
    buildingId: parcel.buildingId && okBuildings.has(parcel.buildingId) ? parcel.buildingId : null,
    sensorTargets: [...new Set(parcel.sensorTargets.filter((id) => okEquipment.has(id)))],
  }));
}
