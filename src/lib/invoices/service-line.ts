import type { ClosingLine } from "@/lib/closing-documents/types";

/**
 * Разовый счёт на услугу (2026-12-11, «Услуга по настройке программного
 * обеспечения (7 объектов)» для ООО «Монтана»): не тариф и не пополнение —
 * произвольная строка с ценой и скидкой из карточки клиента. Живёт тем же
 * заказом `paymentMethod = "invoice"` (номер, PDF, ЭДО, сверка выписки,
 * «Оплата поступила»), но с ключом `service`: подписку не продлевает, баланс
 * не пополняет, счета на подписку его не закрывают.
 *
 * В счёте строка — по цене без скидки, под «Итого» — строка «Скидка» (суммой,
 * без процента), «Всего к оплате» — со скидкой (решение владельца 11.12.2026).
 * В УПД — одна строка на сумму оплаты.
 *
 * Строка хранится в `bundleConfig.service` заказа — в ней нет id
 * оборудования, поэтому `normalizeHardwareConfig` её не видит.
 */
export const SERVICE_TARIFF_KEY = "service";

/** Ключи заказов не на подписку: их не закрывают и не считают оплатой тарифа. */
export const NON_SUBSCRIPTION_TARIFF_KEYS = ["balance_topup", SERVICE_TARIFF_KEY];

export const SERVICE_AFTER_PAYMENT = "Услуга оказывается после поступления оплаты на расчётный счёт Исполнителя.";

export type ServiceLine = {
  title: string;
  qty: number;
  unit: string;
  /** Цена за единицу до скидки, ₽ — она и стоит в таблице счёта. */
  priceRub: number;
  /** Скидка, % от суммы строки (0 — без скидки). */
  discountPercent: number;
  /** Скидка суммой, ₽; если больше нуля — вместо процента. */
  discountRub?: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export function isServiceOrder(order: { tariffKey?: string | null } | null | undefined): boolean {
  return order?.tariffKey === SERVICE_TARIFF_KEY;
}

/** Сумма без скидки, скидка в рублях и к оплате. */
export function serviceLineTotals(line: Pick<ServiceLine, "qty" | "priceRub" | "discountPercent" | "discountRub">) {
  const fullRub = round2(Math.max(0, line.priceRub) * Math.max(0, line.qty));
  const byRub = Math.max(0, line.discountRub ?? 0);
  const percent = Math.min(100, Math.max(0, line.discountPercent || 0));
  const discountRub = round2(Math.min(fullRub, byRub > 0 ? byRub : (fullRub * percent) / 100));
  const sumRub = round2(fullRub - discountRub);
  return { fullRub, discountRub, sumRub, unitRub: line.qty > 0 ? round2(sumRub / line.qty) : 0 };
}

/** `bundleConfig` заказа для строки услуги. */
export function serviceBundleConfig(line: ServiceLine): { service: ServiceLine } {
  return { service: line };
}

/** Строка услуги из `bundleConfig` заказа; нет или битая — null. */
export function readServiceLine(bundleConfig: unknown): ServiceLine | null {
  if (!bundleConfig || typeof bundleConfig !== "object") return null;
  const raw = (bundleConfig as Record<string, unknown>).service;
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim() : "";
  const qty = Number(r.qty);
  const priceRub = Number(r.priceRub);
  const discountPercent = Number(r.discountPercent ?? 0);
  const discountRub = Number(r.discountRub ?? 0);
  if (!title || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(priceRub) || priceRub < 0) return null;
  return {
    title,
    qty,
    unit: typeof r.unit === "string" && r.unit.trim() ? r.unit.trim() : "усл. ед.",
    priceRub,
    discountPercent: Number.isFinite(discountPercent) ? Math.min(100, Math.max(0, discountPercent)) : 0,
    ...(Number.isFinite(discountRub) && discountRub > 0 ? { discountRub } : {}),
  };
}

const unitCodeOf = (unit: string) => (unit === "шт" ? "796" : unit === "ч" ? "356" : "876");

/** Строка таблицы счёта — по цене без скидки. */
export function serviceInvoiceLine(line: ServiceLine): ClosingLine {
  const { fullRub } = serviceLineTotals(line);
  return { title: line.title, unit: line.unit, unitCode: unitCodeOf(line.unit), qty: line.qty, priceRub: line.priceRub, sumRub: fullRub };
}

/** Строка УПД — на сумму оплаты (со скидкой). */
export function serviceClosingLine(line: ServiceLine): ClosingLine {
  const { unitRub, sumRub } = serviceLineTotals(line);
  return { title: line.title, unit: line.unit, unitCode: unitCodeOf(line.unit), qty: line.qty, priceRub: unitRub, sumRub };
}
