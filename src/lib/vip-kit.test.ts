import assert from "node:assert/strict";
import { test } from "node:test";

import {
  describeVipKitOrder,
  isVipEquipmentState,
  normalizeVipKitOrder,
  VIP_KIT_ADDON_MAX,
  VIP_KIT_LEGAL_NAMES,
  vipKitAddonsTotal,
} from "@/lib/vip-kit";

test("комплект ВИП — без SIM: роутер Wi-Fi", () => {
  assert.equal(VIP_KIT_LEGAL_NAMES.router, "роутер Wi-Fi");
});

test("заказ оборудования: мусор отбрасывается, количество обрезается", () => {
  const items = normalizeVipKitOrder({ sensor: "3", socket: -2, router: 1.7, tablet: 999, hacker: 5 });
  assert.deepEqual(items, { sensor: 3, router: 1, tablet: VIP_KIT_ADDON_MAX });
  assert.equal(vipKitAddonsTotal({ sensor: 2, socket: 1 }), 5990 * 2 + 2990);
});

test("состав заказа для менеджера — с ценами по прайсу", () => {
  const lines = describeVipKitOrder({ sensor: 2 }).map((line) => line.replace(/ /g, " "));
  assert.deepEqual(lines, ["Датчик температуры × 2 — 11 980 ₽"]);
});

test("«Оборудование» — только у ВИП", () => {
  assert.equal(isVipEquipmentState({ tier: "vip", paidTier: "vip" }), true);
  assert.equal(isVipEquipmentState({ tier: "premium", paidTier: "premium" }), false);
  assert.equal(isVipEquipmentState({ tier: "trial", paidTier: null }), false);
  assert.equal(isVipEquipmentState({ tier: "unrestricted", paidTier: null }, "free"), false);
  assert.equal(isVipEquipmentState({ tier: "exempt", paidTier: null }, "vip"), true);
  assert.equal(isVipEquipmentState(null), false);
});
