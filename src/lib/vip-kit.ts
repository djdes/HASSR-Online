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
