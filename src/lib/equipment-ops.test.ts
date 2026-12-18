import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addMonths,
  canMoveShipment,
  canNotifyOffline,
  cdekTrackingUrl,
  dueReturnReminder,
  isSensorSilent,
  kitPenaltyRub,
  kitReturnDueAt,
  normalizeParcels,
  rentalNeedsBilling,
  shipmentStatusFromCdek,
} from "@/lib/equipment-ops";
import { DEFAULT_VIP_KIT_PRICES, mergeVipKitOrders, normalizeVipKitPrices, vipKitAddonsTotal } from "@/lib/vip-kit";

const DAY = 24 * 60 * 60 * 1000;

test("статусы СДЭК → статус отправки", () => {
  assert.equal(shipmentStatusFromCdek("CREATED"), "created");
  assert.equal(shipmentStatusFromCdek("accepted"), "created");
  assert.equal(shipmentStatusFromCdek("RECEIVED_AT_SHIPMENT_WAREHOUSE"), "in_transit");
  assert.equal(shipmentStatusFromCdek("SOME_NEW_TRANSIT_CODE"), "in_transit");
  assert.equal(shipmentStatusFromCdek("ACCEPTED_AT_PICK_UP_POINT"), "ready");
  assert.equal(shipmentStatusFromCdek("POSTOMAT_POSTED"), "ready");
  assert.equal(shipmentStatusFromCdek("DELIVERED"), "delivered");
  assert.equal(shipmentStatusFromCdek("NOT_DELIVERED"), "problem");
  assert.equal(shipmentStatusFromCdek("INVALID"), "error");
  assert.equal(shipmentStatusFromCdek(""), null);
  assert.equal(shipmentStatusFromCdek(null), null);
});

test("доставленную и отменённую отправку не откатываем", () => {
  assert.equal(canMoveShipment("delivered", "in_transit"), false);
  assert.equal(canMoveShipment("cancelled", "created"), false);
  assert.equal(canMoveShipment("in_transit", "delivered"), true);
  assert.equal(canMoveShipment("ready", "ready"), false);
});

test("ссылка на отслеживание СДЭК", () => {
  assert.equal(cdekTrackingUrl("1234567890"), "https://www.cdek.ru/ru/tracking?order_id=1234567890");
  assert.equal(cdekTrackingUrl("  "), null);
  assert.equal(cdekTrackingUrl(null), null);
});

test("посылки: пустые отбрасываются, ошибки — с номером посылки", () => {
  const ok = normalizeParcels([
    { items: {}, delivery: { mode: "pvz", city: "Москва", pointCode: "MSK1" } },
    {
      buildingId: "b1",
      items: { sensor: "2", hacker: 3 },
      delivery: { mode: "pvz", city: " Москва ", cityCode: 44, pointCode: "MSK1", address: "игнор" },
      sensorTargets: ["e1", "e2", "e3", 5],
    },
  ]);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.parcels.length, 1);
  assert.deepEqual(ok.parcels[0], {
    buildingId: "b1",
    items: { sensor: 2 },
    delivery: { mode: "pvz", city: "Москва", cityCode: 44, pointCode: "MSK1", pointAddress: null, address: null },
    sensorTargets: ["e1", "e2"],
  });

  assert.deepEqual(normalizeParcels([]), { ok: false, error: { index: 0, code: "empty" } });
  assert.deepEqual(normalizeParcels([{ items: { sensor: 1 }, delivery: { mode: "door", city: "Тула" } }]), {
    ok: false,
    error: { index: 0, code: "address" },
  });
  assert.deepEqual(
    normalizeParcels([
      { items: { sensor: 1 }, delivery: { mode: "door", city: "Тула", address: "ул. Ленина, 1" } },
      { items: { socket: 1 }, delivery: { mode: "pvz", city: "Тула" } },
    ]),
    { ok: false, error: { index: 1, code: "point" } },
  );
  assert.deepEqual(normalizeParcels([{ items: { sensor: 1 }, delivery: { mode: "pvz", city: "Т" } }]), {
    ok: false,
    error: { index: 0, code: "city" },
  });
});

test("срок возврата: не раньше 14 дней от момента, когда заметили", () => {
  const ended = new Date("2026-12-01T00:00:00Z");
  assert.equal(kitReturnDueAt(ended, new Date("2026-12-02T00:00:00Z")).toISOString(), "2026-12-16T00:00:00.000Z");
  // Реестр заполнили через месяц после окончания ВИП — срок от «заметили».
  assert.equal(kitReturnDueAt(ended, new Date("2027-01-10T00:00:00Z")).toISOString(), "2027-01-24T00:00:00.000Z");
  assert.equal(kitReturnDueAt(null, new Date("2027-01-10T00:00:00Z")).toISOString(), "2027-01-24T00:00:00.000Z");
});

test("напоминания о возврате: по порогам, без повторов", () => {
  const due = new Date("2026-12-20T12:00:00Z");
  assert.equal(dueReturnReminder(due, new Date(due.getTime() - 12 * DAY), []), null);
  assert.equal(dueReturnReminder(due, new Date(due.getTime() - 9 * DAY), []), 10);
  assert.equal(dueReturnReminder(due, new Date(due.getTime() - 4 * DAY), [10]), 5);
  // Пропустили крон на неделю — шлём одно, самое близкое к сроку.
  assert.equal(dueReturnReminder(due, new Date(due.getTime() - 0.5 * DAY), []), 1);
  assert.equal(dueReturnReminder(due, new Date(due.getTime() - 0.5 * DAY), [10, 5, 1]), null);
  assert.equal(dueReturnReminder(due, new Date(due.getTime() + 2 * DAY), []), null);
});

test("штраф за невозврат — стоимость × 3", () => {
  assert.equal(kitPenaltyRub(["sensor", "router"]), (2000 + 3000) * 3);
  assert.equal(kitPenaltyRub(["unknown"]), 0);
});

test("датчик молчит дольше 3 часов", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  assert.equal(isSensorSilent(new Date(now.getTime() - 4 * 3600_000), now, null), true);
  assert.equal(isSensorSilent(new Date(now.getTime() - 2 * 3600_000), now, null), false);
  // Ни одного показания: считаем от привязки.
  assert.equal(isSensorSilent(null, now, new Date(now.getTime() - 5 * 3600_000)), true);
  assert.equal(isSensorSilent(null, now, null), false);
  assert.equal(canNotifyOffline(new Date(now.getTime() - 23 * 3600_000), now), false);
  assert.equal(canNotifyOffline(new Date(now.getTime() - 25 * 3600_000), now), true);
  assert.equal(canNotifyOffline(null, now), true);
});

test("аренда: месяцы и продление", () => {
  assert.equal(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString(), "2026-02-28T10:00:00.000Z");
  assert.equal(addMonths(new Date("2026-12-15T00:00:00Z"), 1).toISOString(), "2027-01-15T00:00:00.000Z");
  const now = new Date("2026-12-18T00:00:00Z");
  assert.equal(rentalNeedsBilling(new Date(now.getTime() + 2 * DAY), now), true);
  assert.equal(rentalNeedsBilling(new Date(now.getTime() + 10 * DAY), now), false);
});

test("цены из настроек: мусор — по умолчанию", () => {
  const prices = normalizeVipKitPrices({ sale: { sensor: "4990", socket: -1, tablet: "abc" }, rent: null });
  assert.equal(prices.sale.sensor, 4990);
  assert.equal(prices.sale.socket, DEFAULT_VIP_KIT_PRICES.sale.socket);
  assert.equal(prices.sale.tablet, DEFAULT_VIP_KIT_PRICES.sale.tablet);
  assert.deepEqual(prices.rent, DEFAULT_VIP_KIT_PRICES.rent);
  assert.equal(vipKitAddonsTotal({ sensor: 2 }, prices.sale), 9980);
  assert.deepEqual(mergeVipKitOrders([{ sensor: 1 }, { sensor: 2, socket: 1 }]), { sensor: 3, socket: 1 });
});
