import { TOPUP_TARIFF_KEY } from "@/lib/balance/topup-core";
import { SERVICE_TARIFF_KEY } from "@/lib/invoices/service-line";

/**
 * «Заказы» (2026-12-11): подписка или услуга одним заказом — заявка,
 * списание с баланса и счёт на остаток. Заказ — это `PaymentOrder`:
 * `pointsSpent` — часть, списанная с баланса при оформлении, `amountRub` —
 * часть по счёту (или кассе). Номер заказа = номер счёта.
 *
 * Здесь — чистые правила без БД: тип и статус заказа, деление суммы между
 * балансом и счётом, ключи строк баланса. Сервер — `orders.server.ts`.
 */

export type ClientOrderKind = "subscription" | "service";

/** «Ждёт расчёта» — заявка из каталога без цены; остальное — по заказу. */
export type ClientOrderStatus = "quote" | "awaiting" | "paid" | "done" | "cancelled" | "refunded";

export const CLIENT_ORDER_STATUSES: readonly ClientOrderStatus[] = ["quote", "awaiting", "paid", "done", "cancelled", "refunded"];

/** Тип заказа по ключу тарифа; пополнение баланса — не заказ (null). */
export function clientOrderKind(tariffKey: string): ClientOrderKind | null {
  if (tariffKey === TOPUP_TARIFF_KEY) return null;
  return tariffKey === SERVICE_TARIFF_KEY ? "service" : "subscription";
}

export function clientOrderStatus(order: {
  status: string;
  tariffKey: string;
  fulfilledAt?: Date | null;
  refundedAt?: Date | null;
}): ClientOrderStatus {
  if (order.refundedAt) return "refunded";
  if (order.status === "pending") return "awaiting";
  if (order.status === "paid" || order.status === "completed") {
    return order.tariffKey === SERVICE_TARIFF_KEY && order.fulfilledAt ? "done" : "paid";
  }
  return "cancelled";
}

/**
 * Какие заказы показывать в «Заказах»: не пополнения и не брошенные попытки
 * оплаты картой (касса создаёт заказ на каждое нажатие «Оплатить»).
 */
export function isListedClientOrder(order: { tariffKey: string; status: string; paymentMethod: string }): boolean {
  if (clientOrderKind(order.tariffKey) === null) return false;
  if (order.status === "pending") return order.paymentMethod === "invoice";
  if (order.status === "cancelled" || order.status === "expired") return order.paymentMethod === "invoice";
  return true;
}

/** Целые рубли не меньше нуля; не-числа — ноль. */
function rub(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export type OrderPaymentSplit = {
  totalRub: number;
  /** Списывается с баланса сразу при оформлении. */
  fromBalanceRub: number;
  /** Остаток — счётом; 0 — заказ оплачен целиком с баланса. */
  toInvoiceRub: number;
};

/**
 * Деление суммы заказа (решение владельца 11.12.2026): галочка «Списать с
 * баланса» стоит — списываем сколько есть, не больше суммы, на остаток
 * счёт. Галочки нет — счёт на всю сумму. Баллы — целые рубли.
 */
export function splitOrderPayment(input: { totalRub: number; balanceRub: number; useBalance: boolean }): OrderPaymentSplit {
  const totalRub = rub(input.totalRub);
  const fromBalanceRub = input.useBalance ? Math.min(totalRub, Math.floor(Math.max(0, Number.isFinite(input.balanceRub) ? input.balanceRub : 0))) : 0;
  return { totalRub, fromBalanceRub, toInvoiceRub: totalRub - fromBalanceRub };
}

/** Списание части заказа при оформлении — та же строка, что у оплаты картой с баллами. */
export function orderSpendDedupeKey(orderId: number): string {
  return `order_spend:${orderId}`;
}

/** Остаток заказа оплачен с баланса позже (пополнение пришло другим путём). */
export function orderSettleDedupeKey(orderId: number): string {
  return `order_settle:${orderId}`;
}

/** Возврат списанного с баланса при отмене заказа (тот же, что у неоплаченного заказа кассы). */
export function orderReleaseDedupeKey(orderId: number): string {
  return `order_release:${orderId}`;
}

/**
 * Какие заказы «Ждёт оплаты» закрыть с баланса после пополнения: от старых к
 * новым, пока хватает. Не хватает на очередной — его пропускаем и смотрим
 * следующий (он может быть меньше).
 */
export function pickOrdersToSettle<T extends { id: number; amountRub: number; createdAt: Date }>(
  orders: readonly T[],
  balanceRub: number,
): T[] {
  let left = Math.floor(Math.max(0, balanceRub));
  const picked: T[] = [];
  const sorted = [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  for (const order of sorted) {
    const amount = Math.round(order.amountRub);
    if (amount <= 0 || amount > left) continue;
    picked.push(order);
    left -= amount;
  }
  return picked;
}

/** Строка «С баланса … · по счёту …» для уведомлений и описания заказа. */
export function splitNote(split: Pick<OrderPaymentSplit, "fromBalanceRub" | "toInvoiceRub">): string {
  const fmt = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;
  if (split.fromBalanceRub > 0 && split.toInvoiceRub > 0) return `с баланса ${fmt(split.fromBalanceRub)}, по счёту ${fmt(split.toInvoiceRub)}`;
  if (split.fromBalanceRub > 0) return `оплачено с баланса ${fmt(split.fromBalanceRub)}`;
  return `по счёту ${fmt(split.toInvoiceRub)}`;
}
