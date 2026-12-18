/**
 * Оборудование ВИП — чистая логика без БД (2026-12-18): статусы отправок
 * СДЭК, сроки возврата комплекта, штраф, «датчик молчит», периоды аренды,
 * разбор посылок заказа на несколько точек. Серверная часть —
 * `equipment-shipments.server.ts`, `kit-devices.server.ts`,
 * `equipment-rentals.server.ts`.
 */

import {
  VIP_KIT_ADDON_MAX,
  VIP_KIT_ITEMS,
  VIP_KIT_PENALTY_MULTIPLIER,
  VIP_KIT_RETURN_DAYS,
  VIP_KIT_VALUE,
  isVipKitItemId,
  type VipKitItemId,
} from "@/lib/vip-kit";

export type ShipmentStatus =
  | "awaiting_payment"
  | "paid"
  | "created"
  | "in_transit"
  | "ready"
  | "delivered"
  | "problem"
  | "cancelled"
  | "error";

export const SHIPMENT_STATUSES: readonly ShipmentStatus[] = [
  "awaiting_payment",
  "paid",
  "created",
  "in_transit",
  "ready",
  "delivered",
  "problem",
  "cancelled",
  "error",
];

/** Отправки, которые ещё едут: их опрашивает крон, если вебхук промолчал. */
export const OPEN_SHIPMENT_STATUSES: readonly ShipmentStatus[] = ["created", "in_transit", "ready", "problem"];

export type ShipmentKind = "order" | "rental" | "replacement" | "return";

export function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return typeof value === "string" && (SHIPMENT_STATUSES as readonly string[]).includes(value);
}

/**
 * Код статуса заказа СДЭК → статус отправки. Неизвестный код после
 * создания — «в пути»: СДЭК добавляет промежуточные статусы, и считать
 * их ошибкой нельзя.
 */
export function shipmentStatusFromCdek(code: string | null | undefined): ShipmentStatus | null {
  const value = String(code ?? "").trim().toUpperCase();
  if (!value) return null;
  if (value === "DELIVERED") return "delivered";
  if (value === "INVALID") return "error";
  if (value === "NOT_DELIVERED" || value === "RETURNED" || value === "RETURNED_TO_SENDER_CITY_WAREHOUSE") return "problem";
  if (value === "CREATED" || value === "ACCEPTED") return "created";
  if (value === "ACCEPTED_AT_PICK_UP_POINT" || value === "POSTOMAT_POSTED" || value === "READY_FOR_PICKUP") return "ready";
  return "in_transit";
}

/** Можно ли перейти из статуса в статус: финальные не откатываются. */
export function canMoveShipment(from: ShipmentStatus, to: ShipmentStatus): boolean {
  if (from === to) return false;
  if (from === "delivered" || from === "cancelled") return false;
  return true;
}

/** О каких статусах пишем клиенту. */
export const CLIENT_NOTIFIED_STATUSES: readonly ShipmentStatus[] = ["in_transit", "ready", "delivered", "problem"];

export function cdekTrackingUrl(trackNumber: string | null | undefined): string | null {
  const value = String(trackNumber ?? "").trim();
  return value ? `https://www.cdek.ru/ru/tracking?order_id=${encodeURIComponent(value)}` : null;
}

export type ParcelItems = Partial<Record<VipKitItemId, number>>;

export type ParcelDelivery = {
  mode: "pvz" | "door";
  city: string;
  cityCode: number | null;
  pointCode: string | null;
  pointAddress: string | null;
  address: string | null;
};

export type ParcelInput = {
  buildingId: string | null;
  items: ParcelItems;
  delivery: ParcelDelivery;
  /** id карточек оборудования для датчиков, по порядку. */
  sensorTargets: string[];
};

export const MAX_PARCELS = 20;

function str(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed ? trimmed : null;
}

/** Количество позиций посылки: целое 0…max, мусор отбрасывается. */
export function normalizeParcelItems(raw: unknown): ParcelItems {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: ParcelItems = {};
  for (const id of VIP_KIT_ITEMS) {
    const value = Math.floor(Number(source[id]) || 0);
    if (value > 0) out[id] = Math.min(VIP_KIT_ADDON_MAX, value);
  }
  return out;
}

export type ParcelError = { index: number; code: "empty" | "city" | "point" | "address" };

/**
 * Посылки заказа: одна на точку. Возвращает либо нормализованные посылки,
 * либо первую ошибку (номер посылки и что не так). Пустые посылки (без
 * позиций) отбрасываются; если не осталось ни одной — ошибка «empty».
 */
export function normalizeParcels(raw: unknown): { ok: true; parcels: ParcelInput[] } | { ok: false; error: ParcelError } {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_PARCELS) : [];
  const parcels: ParcelInput[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index] && typeof list[index] === "object" ? (list[index] as Record<string, unknown>) : {};
    const items = normalizeParcelItems(entry.items);
    if (Object.keys(items).length === 0) continue;
    const d = entry.delivery && typeof entry.delivery === "object" ? (entry.delivery as Record<string, unknown>) : {};
    const mode = d.mode === "door" ? "door" : "pvz";
    const city = str(d.city, 160);
    if (!city || city.length < 2) return { ok: false, error: { index, code: "city" } };
    const cityCodeRaw = Number(d.cityCode);
    const cityCode = Number.isInteger(cityCodeRaw) && cityCodeRaw > 0 ? cityCodeRaw : null;
    const pointCode = mode === "pvz" ? str(d.pointCode, 40) : null;
    const pointAddress = mode === "pvz" ? str(d.pointAddress, 300) : null;
    const address = mode === "door" ? str(d.address, 300) : null;
    if (mode === "pvz" && !pointCode && !pointAddress) return { ok: false, error: { index, code: "point" } };
    if (mode === "door" && !address) return { ok: false, error: { index, code: "address" } };
    const targets = Array.isArray(entry.sensorTargets)
      ? entry.sensorTargets.filter((value): value is string => typeof value === "string" && value.length > 0 && value.length <= 64)
      : [];
    parcels.push({
      buildingId: str(entry.buildingId, 64),
      items,
      delivery: { mode, city, cityCode, pointCode, pointAddress, address },
      sensorTargets: targets.slice(0, items.sensor ?? 0),
    });
  }
  if (parcels.length === 0) return { ok: false, error: { index: 0, code: "empty" } };
  return { ok: true, parcels };
}

export function describeDelivery(delivery: ParcelDelivery): string {
  const city = `${delivery.city}${delivery.cityCode ? ` (код СДЭК ${delivery.cityCode})` : ""}`;
  return delivery.mode === "pvz"
    ? `СДЭК, пункт выдачи: ${city}, ${[delivery.pointCode, delivery.pointAddress].filter(Boolean).join(" — ")}`
    : `СДЭК, курьером до двери: ${city}, ${delivery.address}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Срок возврата комплекта: `VIP_KIT_RETURN_DAYS` после окончания ВИП, но не
 * раньше чем через столько же дней после того, как мы это заметили (реестр
 * могли заполнить задним числом — штраф без предупреждения нельзя).
 */
export function kitReturnDueAt(vipEndedAt: Date | null, detectedAt: Date, days = VIP_KIT_RETURN_DAYS): Date {
  const fromEnd = vipEndedAt ? vipEndedAt.getTime() + days * DAY_MS : 0;
  const fromDetection = detectedAt.getTime() + days * DAY_MS;
  return new Date(Math.max(fromEnd, fromDetection));
}

/** Напоминания о возврате: за 10, 5 и 1 день и в день срока. */
export const RETURN_REMINDER_DAYS: readonly number[] = [10, 5, 1, 0];

/**
 * Какое напоминание пора отправить: наименьший порог, который уже наступил
 * и ещё не отправлен. `sent` — пороги, о которых уже писали.
 */
export function dueReturnReminder(dueAt: Date, now: Date, sent: readonly number[]): number | null {
  const daysLeft = Math.ceil((dueAt.getTime() - now.getTime()) / DAY_MS);
  if (daysLeft < 0) return null;
  const candidates = RETURN_REMINDER_DAYS.filter((threshold) => daysLeft <= threshold && !sent.includes(threshold));
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/** Штраф за невозврат: стоимость устройства × `VIP_KIT_PENALTY_MULTIPLIER`. */
export function kitPenaltyRub(kinds: readonly string[]): number {
  return kinds.reduce((sum, kind) => sum + (isVipKitItemId(kind) ? VIP_KIT_VALUE[kind] * VIP_KIT_PENALTY_MULTIPLIER : 0), 0);
}

/** Датчик молчит дольше `hours` часов — пора предупредить. */
export const SENSOR_OFFLINE_HOURS = 3;

export function isSensorSilent(lastReadingAt: Date | null, now: Date, boundAt: Date | null, hours = SENSOR_OFFLINE_HOURS): boolean {
  const since = lastReadingAt ?? boundAt;
  if (!since) return false;
  return now.getTime() - since.getTime() > hours * 60 * 60 * 1000;
}

/** Предупреждать о молчащем датчике не чаще раза в сутки. */
export function canNotifyOffline(lastNotifiedAt: Date | null, now: Date): boolean {
  return !lastNotifiedAt || now.getTime() - lastNotifiedAt.getTime() >= DAY_MS;
}

/** +N месяцев к дате; 31 января + 1 месяц = последний день февраля. */
export function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/** Аренду пора продлить счётом: оплачено меньше чем на 3 дня вперёд. */
export function rentalNeedsBilling(paidUntil: Date, now: Date, leadDays = 3): boolean {
  return paidUntil.getTime() - now.getTime() <= leadDays * DAY_MS;
}

/** Холодильники без датчика → сколько датчиков предложить. */
export function suggestedSensorCount(fridgesWithoutSensor: number): number {
  return Math.max(0, Math.min(VIP_KIT_ADDON_MAX, Math.floor(fridgesWithoutSensor)));
}
