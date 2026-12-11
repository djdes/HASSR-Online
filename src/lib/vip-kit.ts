/**
 * Комплект оборудования тарифа VIP (11.12.2026): роутер 4G с SIM, датчик
 * температуры, умная розетка и планшет в чехле входят в подписку. Докупка —
 * разово, по цене ×3 от розничной (с настройкой и доставкой).
 *
 * Розница на 11.12.2026: роутер Digma DWR-N302LTE ≈ 3 000 ₽, датчик Tuya
 * с выносным зондом ≈ 2 000 ₽, розетка ≈ 1 000 ₽, планшет Galaxy Tab A11
 * ≈ 12 000 ₽ + чехол.
 */

export type VipKitItemId = "router" | "sensor" | "socket" | "tablet";

/** Что входит в VIP — по одной штуке на точку, в этом порядке на лендинге. */
export const VIP_KIT_ITEMS: readonly VipKitItemId[] = ["router", "sensor", "socket", "tablet"];

export type VipKitAddon = { id: VipKitItemId; price: number };

/** Докупка: датчики — первыми, ради них блок и сделан. */
export const VIP_KIT_ADDONS: readonly VipKitAddon[] = [
  { id: "sensor", price: 5990 },
  { id: "socket", price: 2990 },
  { id: "router", price: 8990 },
  { id: "tablet", price: 35990 },
];

/** Потолок счётчика одной позиции. */
export const VIP_KIT_ADDON_MAX = 20;

export function vipKitAddonsTotal(qty: Partial<Record<VipKitItemId, number>>): number {
  return VIP_KIT_ADDONS.reduce((sum, addon) => sum + addon.price * Math.max(0, Math.min(VIP_KIT_ADDON_MAX, Math.floor(qty[addon.id] ?? 0))), 0);
}

/**
 * Стоимость комплекта для оферты и договора (11.12.2026): оборудование ВИП
 * остаётся собственностью Исполнителя; не вернул в срок, утратил или
 * повредил — штраф ×3 от этой стоимости.
 */
export const VIP_KIT_VALUE: Readonly<Record<VipKitItemId, number>> = { router: 3000, sensor: 2000, socket: 1000, tablet: 12700 };
export const VIP_KIT_PENALTY_MULTIPLIER = 3;
/** Срок возврата после окончания оплаченного ВИП, календарных дней. */
export const VIP_KIT_RETURN_DAYS = 14;

/** Названия для юридических текстов, в порядке `VIP_KIT_ITEMS`. */
export const VIP_KIT_LEGAL_NAMES: Readonly<Record<VipKitItemId, string>> = {
  router: "роутер 4G с SIM-картой",
  sensor: "датчик температуры",
  socket: "умная розетка",
  tablet: "планшет с чехлом",
};

export function vipKitValueTotal(): number {
  return VIP_KIT_ITEMS.reduce((sum, id) => sum + VIP_KIT_VALUE[id], 0);
}

const rub = (value: number) => `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}\u00a0₽`;

/** «роутер 4G с SIM-картой — 3 000 ₽, …, комплект — 18 700 ₽»; `multiplier` — для штрафа. */
export function vipKitPriceLine(multiplier = 1): string {
  const items = VIP_KIT_ITEMS.map((id) => `${VIP_KIT_LEGAL_NAMES[id]} — ${rub(VIP_KIT_VALUE[id] * multiplier)}`);
  return `${items.join(", ")}, комплект целиком — ${rub(vipKitValueTotal() * multiplier)}`;
}
