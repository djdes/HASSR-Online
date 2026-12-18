import "server-only";

import type { EquipmentShipment, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import {
  CdekError,
  cdekConfigured,
  cdekCreateOrder,
  cdekDeleteOrder,
  cdekDeliveryPeriod,
  cdekGetOrder,
  type CdekOrderInfo,
  type CdekOrderInput,
} from "@/lib/cdek.server";
import {
  CLIENT_NOTIFIED_STATUSES,
  OPEN_SHIPMENT_STATUSES,
  canMoveShipment,
  cdekTrackingUrl,
  isShipmentStatus,
  normalizeParcelItems,
  shipmentStatusFromCdek,
  type ParcelInput,
  type ShipmentKind,
  type ShipmentStatus,
} from "@/lib/equipment-ops";
import { readEquipmentSettings, senderReady, type CdekSender } from "@/lib/equipment-settings.server";
import { VIP_KIT_ITEMS, VIP_KIT_TITLES, type VipKitItemId } from "@/lib/vip-kit";

/**
 * Отправки оборудования ВИП (2026-12-18). Заказ из кабинета → посылки
 * (одна на точку) в статусе «ждёт оплаты» → оплата (`completePaidOrder`)
 * → накладная СДЭК, если ключи и отправитель заданы → статусы из вебхука
 * СДЭК или опроса кроном → письмо/Telegram клиенту на каждом шаге →
 * «доставлено»: устройства у клиента, датчики привязываются к холодильникам.
 */

type Db = typeof db | Prisma.TransactionClient;

/** Служебный статус на время запроса к СДЭК (не показывается клиенту как отдельный шаг). */
const CREATING = "creating";

export async function createShipments(
  args: {
    organizationId: string;
    serviceRequestId: string | null;
    kind: ShipmentKind;
    parcels: ParcelInput[];
    recipientName: string;
    recipientPhone: string;
    status?: ShipmentStatus;
  },
  client: Db = db,
): Promise<string[]> {
  const ids: string[] = [];
  for (const parcel of args.parcels) {
    const created = await client.equipmentShipment.create({
      data: {
        organizationId: args.organizationId,
        serviceRequestId: args.serviceRequestId,
        kind: args.kind,
        status: args.status ?? "awaiting_payment",
        buildingId: parcel.buildingId,
        recipientName: args.recipientName,
        recipientPhone: args.recipientPhone,
        deliveryMode: parcel.delivery.mode,
        city: parcel.delivery.city,
        cityCode: parcel.delivery.cityCode,
        pointCode: parcel.delivery.pointCode,
        pointAddress: parcel.delivery.pointAddress,
        address: parcel.delivery.address,
        itemsJson: parcel.items,
        sensorTargetsJson: parcel.sensorTargets.length > 0 ? parcel.sensorTargets : undefined,
      },
      select: { id: true },
    });
    ids.push(created.id);
  }
  return ids;
}

export function shipmentItems(shipment: Pick<EquipmentShipment, "itemsJson">): Partial<Record<VipKitItemId, number>> {
  return normalizeParcelItems(shipment.itemsJson);
}

function shipmentTargets(shipment: Pick<EquipmentShipment, "sensorTargetsJson">): string[] {
  return Array.isArray(shipment.sensorTargetsJson)
    ? shipment.sensorTargetsJson.filter((value): value is string => typeof value === "string")
    : [];
}

export { shipmentTargets };

/**
 * Заявка оплачена (или оформлена без оплаты — замена): посылки из «ждёт
 * оплаты» → «оплачено», резерв устройств со склада, накладная СДЭК.
 * Идемпотентно: повторный вызов ничего не дублирует.
 */
export async function dispatchShipmentsForRequest(serviceRequestId: string): Promise<void> {
  const request = await db.serviceRequest.findUnique({ where: { id: serviceRequestId }, select: { paymentOrderId: true, status: true } });
  if (!request || request.status === "cancelled") return;
  if (request.paymentOrderId !== null) {
    const order = await db.paymentOrder.findUnique({ where: { id: request.paymentOrderId }, select: { status: true } });
    if (!order || !["paid", "completed"].includes(order.status)) return;
  }
  await db.equipmentShipment.updateMany({
    where: { serviceRequestId, status: "awaiting_payment" },
    data: { status: "paid" },
  });
  const { activateRentalsForRequest } = await import("@/lib/equipment-rentals.server");
  await activateRentalsForRequest(serviceRequestId).catch((error) => console.error("[equipment] rentals activation failed", error));
  const shipments = await db.equipmentShipment.findMany({ where: { serviceRequestId, status: "paid" } });
  const { reserveDevicesForShipment } = await import("@/lib/kit-devices.server");
  for (const shipment of shipments) {
    await reserveDevicesForShipment(shipment.id).catch((error) => console.error("[equipment] reserve failed", shipment.id, error));
  }
  await autoCreateCdekOrders(shipments.map((shipment) => shipment.id));
}

/** Оплаченный заказ → посылки по заявке, которая на него ссылается. */
export async function dispatchShipmentsForPaidOrder(orderId: number): Promise<void> {
  const requests = await db.serviceRequest.findMany({ where: { paymentOrderId: orderId }, select: { id: true } });
  for (const request of requests) await dispatchShipmentsForRequest(request.id);
}

/** Заказ отменён — посылки, которые ещё не уехали, тоже. */
export async function cancelShipmentsForRequest(serviceRequestId: string): Promise<void> {
  const shipments = await db.equipmentShipment.findMany({
    where: { serviceRequestId, status: { in: ["awaiting_payment", "paid", "created", "error"] } },
  });
  for (const shipment of shipments) await cancelShipment(shipment.id).catch(() => undefined);
}

async function autoCreateCdekOrders(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const settings = await readEquipmentSettings();
  if (!settings.ops.autoCreate || !senderReady(settings.sender) || !(await cdekConfigured())) return;
  for (const id of ids) {
    await createCdekOrderForShipment(id, settings.sender).catch((error) =>
      console.error("[equipment] auto cdek order failed", id, error),
    );
  }
}

function phoneDigits(value: string): string {
  const digits = value.replace(/[^\d+]/g, "");
  if (/^8\d{10}$/.test(digits)) return `+7${digits.slice(1)}`;
  if (/^7\d{10}$/.test(digits)) return `+${digits}`;
  return digits;
}

export function buildCdekOrder(shipment: EquipmentShipment, sender: CdekSender, organizationName: string | null): CdekOrderInput {
  const items = shipmentItems(shipment);
  const ids = VIP_KIT_ITEMS.filter((id) => (items[id] ?? 0) > 0);
  const weight = ids.reduce((sum, id) => sum + sender.packages[id].weight * items[id]!, 0);
  const pack = ids.reduce(
    (box, id) => ({
      length: Math.max(box.length, sender.packages[id].length),
      width: Math.max(box.width, sender.packages[id].width),
      height: box.height + sender.packages[id].height * items[id]!,
    }),
    { length: 10, width: 10, height: 0 },
  );
  const goods = ids.map((id) => ({
    name: VIP_KIT_TITLES[id],
    ware_key: id,
    payment: { value: 0 },
    cost: 0,
    weight: sender.packages[id].weight,
    amount: items[id]!,
  }));
  const ours = { company: sender.company, name: sender.name, phones: [{ number: phoneDigits(sender.phone) }] };
  const theirs = {
    company: organizationName ?? undefined,
    name: shipment.recipientName,
    phones: [{ number: phoneDigits(shipment.recipientPhone) }],
  };
  const base = {
    type: sender.orderType,
    number: `WS-${shipment.id}`,
    comment: shipment.kind === "return" ? "Возврат оборудования WeSetup" : "Оборудование WeSetup",
    packages: [
      {
        number: "1",
        weight: Math.max(100, weight),
        length: Math.min(150, pack.length),
        width: Math.min(150, pack.width),
        height: Math.min(150, Math.max(5, pack.height)),
        items: goods,
      },
    ],
  };
  if (shipment.kind === "return") {
    return {
      ...base,
      tariff_code: sender.tariffPvz,
      shipment_point: shipment.pointCode ?? undefined,
      delivery_point: sender.returnPoint || sender.shipmentPoint,
      sender: theirs,
      recipient: ours,
    };
  }
  if (shipment.deliveryMode === "door") {
    return {
      ...base,
      tariff_code: sender.tariffDoor,
      shipment_point: sender.shipmentPoint,
      to_location: { code: shipment.cityCode ?? undefined, city: shipment.city, address: shipment.address ?? "" },
      sender: ours,
      recipient: theirs,
    };
  }
  return {
    ...base,
    tariff_code: sender.tariffPvz,
    shipment_point: sender.shipmentPoint,
    delivery_point: shipment.pointCode ?? undefined,
    sender: ours,
    recipient: theirs,
  };
}

/** Почему накладную не создать автоматически — текст для панели. */
export function cdekOrderBlocker(shipment: Pick<EquipmentShipment, "kind" | "deliveryMode" | "pointCode" | "cityCode">): string | null {
  if (shipment.kind === "return" && !shipment.pointCode) return "Клиент не выбрал пункт СДЭК для сдачи";
  if (shipment.kind !== "return" && shipment.deliveryMode === "pvz" && !shipment.pointCode) {
    return "Пункт выдачи указан текстом — выберите код ПВЗ или оформите накладную вручную";
  }
  if (shipment.kind !== "return" && shipment.deliveryMode === "door" && !shipment.cityCode) {
    return "Город указан текстом — нужен код города СДЭК";
  }
  return null;
}

export async function createCdekOrderForShipment(id: string, senderArg?: CdekSender): Promise<{ ok: true } | { ok: false; error: string }> {
  const shipment = await db.equipmentShipment.findUnique({ where: { id } });
  if (!shipment) return { ok: false, error: "Отправка не найдена" };
  if (shipment.cdekUuid) return { ok: true };
  if (!["paid", "error"].includes(shipment.status) && !(shipment.kind === "return" && shipment.status === "awaiting_payment")) {
    return { ok: false, error: "Накладная — только для оплаченной отправки" };
  }
  const sender = senderArg ?? (await readEquipmentSettings()).sender;
  if (!senderReady(sender)) return { ok: false, error: "Заполните отправителя СДЭК в настройках оборудования" };
  const blocker = cdekOrderBlocker(shipment);
  if (blocker) {
    await db.equipmentShipment.update({ where: { id }, data: { lastError: blocker } });
    return { ok: false, error: blocker };
  }
  const organization = await db.organization.findUnique({ where: { id: shipment.organizationId }, select: { name: true } });
  // Забираем посылку: параллельный вызов (оплата, крон, кнопка) второй накладной не создаст.
  const claimed = await db.equipmentShipment.updateMany({
    where: { id, cdekUuid: null, status: shipment.status },
    data: { status: CREATING },
  });
  if (claimed.count === 0) return { ok: false, error: "Накладная уже оформляется" };
  try {
    const { uuid } = await cdekCreateOrder(buildCdekOrder(shipment, sender, organization?.name ?? null));
    await db.equipmentShipment.update({
      where: { id },
      data: { cdekUuid: uuid, status: "created", lastError: null, cdekStatus: "CREATED", cdekStatusAt: new Date() },
    });
    // Номер СДЭК присваивает асинхронно — заберём сразу, если уже есть.
    await refreshShipment(id).catch(() => undefined);
    return { ok: true };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    const message =
      error instanceof CdekError
        ? error.message
        : timedOut
          ? "СДЭК не ответил вовремя — проверьте в личном кабинете СДЭК, не создан ли заказ WS-" + id
          : "СДЭК недоступен";
    console.error("[equipment] cdek order create failed", id, error);
    await db.equipmentShipment.updateMany({ where: { id, cdekUuid: null }, data: { status: "error", lastError: message } });
    return { ok: false, error: message };
  }
}

/** Забрать статус из СДЭК и применить. */
export async function refreshShipment(id: string): Promise<EquipmentShipment | null> {
  const shipment = await db.equipmentShipment.findUnique({ where: { id } });
  if (!shipment?.cdekUuid) return shipment;
  const info = await cdekGetOrder(shipment.cdekUuid);
  return applyCdekInfo(shipment, info);
}

export async function applyCdekInfo(shipment: EquipmentShipment, info: CdekOrderInfo): Promise<EquipmentShipment> {
  const data: Prisma.EquipmentShipmentUpdateInput = {};
  if (info.cdekNumber && info.cdekNumber !== shipment.trackNumber) data.trackNumber = info.cdekNumber;
  let next: ShipmentStatus | null = null;
  if (info.invalid) {
    next = "error";
    data.lastError = info.invalid;
  } else if (info.status) {
    data.cdekStatus = info.status.code;
    data.cdekStatusName = info.status.name;
    data.cdekStatusAt = info.status.at ?? new Date();
    next = shipmentStatusFromCdek(info.status.code);
  }
  const current = isShipmentStatus(shipment.status) ? shipment.status : "created";
  if (next && canMoveShipment(current, next)) {
    data.status = next;
    if (next === "in_transit" && !shipment.shippedAt) data.shippedAt = new Date();
    if (next === "delivered") data.deliveredAt = info.status?.at ?? new Date();
  }
  const updated = Object.keys(data).length > 0 ? await db.equipmentShipment.update({ where: { id: shipment.id }, data }) : shipment;
  if (data.status) await onShipmentStatus(updated);
  return updated;
}

/** Ручная правка из панели: трек-номер и/или статус. */
export async function updateShipmentManually(
  id: string,
  patch: { trackNumber?: string | null; status?: ShipmentStatus },
): Promise<EquipmentShipment | null> {
  const shipment = await db.equipmentShipment.findUnique({ where: { id } });
  if (!shipment) return null;
  const data: Prisma.EquipmentShipmentUpdateInput = {};
  if (patch.trackNumber !== undefined) data.trackNumber = patch.trackNumber?.trim() || null;
  if (patch.status && patch.status !== shipment.status) {
    data.status = patch.status;
    if (patch.status === "in_transit" && !shipment.shippedAt) data.shippedAt = new Date();
    if (patch.status === "delivered" && !shipment.deliveredAt) data.deliveredAt = new Date();
  }
  if (Object.keys(data).length === 0) return shipment;
  const updated = await db.equipmentShipment.update({ where: { id }, data });
  if (data.status) await onShipmentStatus(updated);
  else if (data.trackNumber && !shipment.trackNumber && updated.status === "in_transit") await notifyClient(updated);
  return updated;
}

export async function cancelShipment(id: string): Promise<{ ok: boolean; error?: string }> {
  const shipment = await db.equipmentShipment.findUnique({ where: { id } });
  if (!shipment) return { ok: false, error: "Отправка не найдена" };
  if (["in_transit", "ready", "delivered"].includes(shipment.status)) {
    return { ok: false, error: "Посылка уже в пути — отмена только через СДЭК" };
  }
  if (shipment.cdekUuid) {
    try {
      await cdekDeleteOrder(shipment.cdekUuid);
    } catch (error) {
      console.error("[equipment] cdek delete failed", id, error);
    }
  }
  await db.equipmentShipment.update({ where: { id }, data: { status: "cancelled" } });
  const { releaseDevicesForShipment } = await import("@/lib/kit-devices.server");
  await releaseDevicesForShipment(id).catch(() => undefined);
  return { ok: true };
}

/** Вебхук СДЭК: тело не подписано — перечитываем заказ по uuid из API. */
export async function handleCdekWebhook(uuid: string): Promise<boolean> {
  const shipment = await db.equipmentShipment.findUnique({ where: { cdekUuid: uuid }, select: { id: true } });
  if (!shipment) return false;
  await refreshShipment(shipment.id);
  return true;
}

/** Крон: опросить отправки в пути, о которых СДЭК давно не сообщал. */
export async function refreshOpenShipments(limit = 60): Promise<{ checked: number; failed: number }> {
  const stale = new Date(Date.now() - 45 * 60 * 1000);
  const shipments = await db.equipmentShipment.findMany({
    where: { status: { in: [...OPEN_SHIPMENT_STATUSES] }, cdekUuid: { not: null }, updatedAt: { lt: stale } },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true },
  });
  let failed = 0;
  for (const shipment of shipments) {
    try {
      const updated = await refreshShipment(shipment.id);
      // Статус не сменился — всё равно отметим проверку, иначе крон зациклится на одних и тех же.
      if (updated) await db.equipmentShipment.update({ where: { id: updated.id }, data: { updatedAt: new Date() } });
    } catch (error) {
      failed += 1;
      console.error("[equipment] refresh failed", shipment.id, error);
    }
  }
  return { checked: shipments.length, failed };
}

/**
 * Посылки, оплаченные без накладной (СДЭК был недоступен) — повторить, но
 * не раньше чем через 10 минут после последнего изменения (свежую посылку
 * оформляет хук оплаты). Зависшие «оформляется» (процесс упал посреди
 * запроса) — в ошибку, менеджер проверит в ЛК СДЭК.
 */
export async function retryPaidShipments(limit = 20): Promise<number> {
  const settled = new Date(Date.now() - 10 * 60 * 1000);
  await db.equipmentShipment.updateMany({
    where: { status: CREATING, cdekUuid: null, updatedAt: { lt: settled } },
    data: { status: "error", lastError: "Оформление накладной прервалось — проверьте в личном кабинете СДЭК" },
  });
  const shipments = await db.equipmentShipment.findMany({
    where: { status: "paid", cdekUuid: null, updatedAt: { lt: settled }, createdAt: { gt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) } },
    take: limit,
    select: { id: true },
  });
  await autoCreateCdekOrders(shipments.map((shipment) => shipment.id));
  return shipments.length;
}

async function onShipmentStatus(shipment: EquipmentShipment): Promise<void> {
  if (shipment.status === "delivered") {
    const { onShipmentDelivered } = await import("@/lib/kit-devices.server");
    await onShipmentDelivered(shipment).catch((error) => console.error("[equipment] delivered hook failed", shipment.id, error));
    await closeRequestIfDelivered(shipment.serviceRequestId).catch(() => undefined);
  }
  if (shipment.status === "in_transit") {
    const { markShipmentDevicesShipped } = await import("@/lib/kit-devices.server");
    await markShipmentDevicesShipped(shipment.id).catch(() => undefined);
  }
  await notifyClient(shipment);
}

async function closeRequestIfDelivered(serviceRequestId: string | null): Promise<void> {
  if (!serviceRequestId) return;
  const open = await db.equipmentShipment.count({
    where: { serviceRequestId, status: { notIn: ["delivered", "cancelled"] } },
  });
  if (open > 0) return;
  const request = await db.serviceRequest.findUnique({ where: { id: serviceRequestId }, select: { paymentOrderId: true, status: true } });
  if (!request || request.status === "done" || request.status === "cancelled") return;
  if (request.paymentOrderId !== null) {
    const { markServiceOrderDone } = await import("@/lib/client-orders/orders.server");
    await markServiceOrderDone(request.paymentOrderId).catch(() => undefined);
  }
  await db.serviceRequest.updateMany({ where: { id: serviceRequestId, status: { in: ["new", "in_progress"] } }, data: { status: "done" } });
}

function notifiedList(shipment: Pick<EquipmentShipment, "notifiedJson">): string[] {
  return Array.isArray(shipment.notifiedJson) ? shipment.notifiedJson.filter((value): value is string => typeof value === "string") : [];
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Письмо и Telegram владельцу о шаге доставки — один раз на статус. */
async function notifyClient(shipment: EquipmentShipment): Promise<void> {
  const status = shipment.status as ShipmentStatus;
  if (!CLIENT_NOTIFIED_STATUSES.includes(status)) return;
  if (shipment.kind === "return" && status !== "delivered") return;
  const sent = notifiedList(shipment);
  if (sent.includes(status)) return;
  const items = shipmentItems(shipment);
  const what = VIP_KIT_ITEMS.filter((id) => (items[id] ?? 0) > 0)
    .map((id) => `${VIP_KIT_TITLES[id]} × ${items[id]}`)
    .join(", ");
  const track = shipment.trackNumber ? `Трек-номер СДЭК: ${shipment.trackNumber}` : null;
  const where =
    shipment.deliveryMode === "pvz"
      ? `Пункт выдачи: ${[shipment.pointAddress, shipment.city].filter(Boolean).join(", ")}`
      : `Адрес: ${[shipment.city, shipment.address].filter(Boolean).join(", ")}`;
  const titles: Record<string, string> =
    shipment.kind === "return"
      ? { delivered: "Мы получили возвращённое оборудование" }
      : {
          in_transit: "Оборудование отправлено",
          ready: "Посылка ждёт вас в пункте выдачи СДЭК",
          delivered: "Посылка получена",
          problem: "С доставкой посылки проблема",
        };
  const notes: Record<string, string> =
    shipment.kind === "return"
      ? { delivered: "Спасибо! Возврат закрыт — устройства сняты с вашей организации." }
      : {
          in_transit: "Следить за посылкой можно по трек-номеру на сайте СДЭК.",
          ready: "Возьмите паспорт. Пункт хранит посылку ограниченное время.",
          delivered: "Датчики уже привязаны к холодильникам — достаточно включить их в розетку рядом с Wi-Fi.",
          problem: "Мы уже разбираемся со СДЭК и свяжемся с вами.",
        };
  const title = titles[status];
  if (!title) return;
  const lines = [title, what ? `Состав: ${what}` : null, shipment.kind === "return" ? null : where, track, notes[status]].filter(
    (line): line is string => Boolean(line),
  );
  const trackUrl = cdekTrackingUrl(shipment.trackNumber);
  const { sendOwnerNotice } = await import("@/lib/billing.server");
  const result = await sendOwnerNotice({
    organizationId: shipment.organizationId,
    kind: `equipment-shipment-${status}`,
    telegramText: lines.map(escapeHtml).join("\n"),
    email: {
      subject: `${title} — WeSetup`,
      title,
      html: `<p>${lines.slice(1).map(escapeHtml).join("<br>")}</p>${
        trackUrl ? `<p><a href="${trackUrl}">Отследить посылку на сайте СДЭК</a></p>` : ""
      }`,
    },
    buttonLabel: "Мои заказы",
    buttonHref: "/settings/vip-equipment#orders",
  }).catch((error) => {
    console.error("[equipment] client notify failed", shipment.id, error);
    return null;
  });
  if (result && (result.telegram || result.email)) {
    await db.equipmentShipment.update({ where: { id: shipment.id }, data: { notifiedJson: [...sent, status] } }).catch(() => undefined);
  }
}

/** Срок доставки для формы заказа: от города отправителя до города клиента. */
export async function deliveryPeriodFor(cityCode: number, mode: "pvz" | "door"): Promise<{ min: number; max: number } | null> {
  const { sender } = await readEquipmentSettings();
  if (!sender.cityCode || !(await cdekConfigured())) return null;
  return cdekDeliveryPeriod({
    tariffCode: mode === "door" ? sender.tariffDoor : sender.tariffPvz,
    fromCityCode: sender.cityCode,
    toCityCode: cityCode,
    weight: sender.packages.sensor.weight,
  });
}

export type ClientShipment = {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  items: Partial<Record<VipKitItemId, number>>;
  city: string;
  where: string;
  trackNumber: string | null;
  trackUrl: string | null;
  statusName: string | null;
  statusAt: string | null;
  buildingName: string | null;
  deliveredAt: string | null;
};

/** «Мои заказы» на странице «Оборудование». */
export async function listClientShipments(organizationId: string, limit = 30): Promise<ClientShipment[]> {
  const rows = await db.equipmentShipment.findMany({
    where: { organizationId, status: { not: "cancelled" } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  const buildingIds = [...new Set(rows.map((row) => row.buildingId).filter((id): id is string => Boolean(id)))];
  const buildings = buildingIds.length
    ? await db.building.findMany({ where: { id: { in: buildingIds }, organizationId }, select: { id: true, name: true } })
    : [];
  const names = new Map(buildings.map((building) => [building.id, building.name]));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    items: shipmentItems(row),
    city: row.city,
    where: row.deliveryMode === "pvz" ? row.pointAddress ?? row.pointCode ?? "" : row.address ?? "",
    trackNumber: row.trackNumber,
    trackUrl: cdekTrackingUrl(row.trackNumber),
    statusName: row.cdekStatusName,
    statusAt: row.cdekStatusAt?.toISOString() ?? null,
    buildingName: row.buildingId ? names.get(row.buildingId) ?? null : null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
  }));
}
