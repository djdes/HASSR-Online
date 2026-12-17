/**
 * Комплект оборудования тарифа VIP (11.12.2026): роутер Wi-Fi (без SIM — к интернету точки), датчик
 * температуры, умная розетка и планшет в чехле входят в подписку. Докупка —
 * разово, по цене ×3 от розничной (с настройкой и доставкой).
 *
 * Розница на 11.12.2026: роутер Netis MW5250 ≈ 3 000 ₽, датчик Tuya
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
  router: "роутер Wi-Fi",
  sensor: "датчик температуры",
  socket: "умная розетка",
  tablet: "планшет с чехлом",
};

export function vipKitValueTotal(): number {
  return VIP_KIT_ITEMS.reduce((sum, id) => sum + VIP_KIT_VALUE[id], 0);
}

const rub = (value: number) => `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}\u00a0₽`;

/** «роутер Wi-Fi — 3 000 ₽, …, комплект — 18 700 ₽»; `multiplier` — для штрафа. */
export function vipKitPriceLine(multiplier = 1): string {
  const items = VIP_KIT_ITEMS.map((id) => `${VIP_KIT_LEGAL_NAMES[id]} — ${rub(VIP_KIT_VALUE[id] * multiplier)}`);
  return `${items.join(", ")}, комплект целиком — ${rub(vipKitValueTotal() * multiplier)}`;
}

/**
 * Докупка оборудования из кабинета ВИП (2026-12-17, страница «Оборудование»):
 * у кого действует ВИП. Демо-кабинет ВИП (`exempt`, план vip) — тоже, чтобы
 * раздел можно было показать.
 */
export function isVipEquipmentState(
  state: { tier: string; kind?: string; paidTier?: string | null } | null | undefined,
  plan?: string | null,
): boolean {
  if (!state) return false;
  if (state.tier === "vip" || state.paidTier === "vip") return true;
  return state.tier === "exempt" && String(plan ?? "").trim() === "vip";
}

/** Количество позиции заказа: целое 0…`VIP_KIT_ADDON_MAX`. */
export function normalizeVipKitOrder(raw: Record<string, unknown>): Partial<Record<VipKitItemId, number>> {
  const out: Partial<Record<VipKitItemId, number>> = {};
  for (const addon of VIP_KIT_ADDONS) {
    const value = Math.floor(Number(raw[addon.id]) || 0);
    if (value > 0) out[addon.id] = Math.min(VIP_KIT_ADDON_MAX, value);
  }
  return out;
}

/** Строки состава для заявки: «Датчик температуры × 2 — 11 980 ₽». */
export function describeVipKitOrder(qty: Partial<Record<VipKitItemId, number>>): string[] {
  const titles: Record<VipKitItemId, string> = {
    router: "Роутер Wi-Fi",
    sensor: "Датчик температуры",
    socket: "Умная розетка",
    tablet: "Планшет в чехле",
  };
  return VIP_KIT_ADDONS.filter((addon) => (qty[addon.id] ?? 0) > 0).map(
    (addon) => `${titles[addon.id]} × ${qty[addon.id]} — ${rub(addon.price * qty[addon.id]!)}`,
  );
}
