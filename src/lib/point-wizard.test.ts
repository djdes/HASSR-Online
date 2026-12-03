import test from "node:test";
import assert from "node:assert/strict";

import { isRoomKind } from "./room-kinds";
import {
  TYPICAL_EQUIPMENT,
  TYPICAL_ROOMS,
  WIZARD_MAX_QUANTITY,
  addCustomRoom,
  emptyEquipmentQuantities,
  guessRoom,
  nextEquipmentNames,
  planEquipment,
  typicalEquipmentQuantities,
  type WizardEquipmentType,
  type WizardRoom,
} from "./point-wizard";

const LABELS: Record<WizardEquipmentType, string> = {
  refrigerator: "Холодильник",
  freezer: "Морозильник",
  fryer: "Фритюрница",
  uv_lamp: "УФ-лампа",
  oven: "Печь",
  dishwasher: "Посудомоечная машина",
};

const ROOMS: WizardRoom[] = [
  { name: "Горячий цех", kind: "kitchen" },
  { name: "Холодный цех", kind: "kitchen" },
  { name: "Склад", kind: "storage" },
  { name: "Мойка", kind: "wash" },
];

test("типовой набор: виды помещений из room-kinds, в наборе есть «Основное производство»", () => {
  for (const room of TYPICAL_ROOMS) assert.ok(isRoomKind(room.kind), room.key);
  assert.ok(TYPICAL_ROOMS.some((room) => room.kind === "production"));
  assert.deepEqual(
    TYPICAL_EQUIPMENT.map((item) => item.type),
    ["refrigerator", "freezer", "fryer", "uv_lamp", "oven", "dishwasher"],
  );
});

test("оборудование по умолчанию не выбрано: типовой набор — только кнопкой", () => {
  // Владелец, 2026-11-18: заранее выставленные холодильник и морозильник
  // создавались «автоматом», и люди путались.
  const empty = emptyEquipmentQuantities();
  assert.deepEqual(Object.keys(empty).sort(), TYPICAL_EQUIPMENT.map((item) => item.type).sort());
  assert.ok(Object.values(empty).every((value) => value === 0));
  assert.deepEqual(planEquipment({ rows: TYPICAL_EQUIPMENT.map((item) => ({ type: item.type, quantity: empty[item.type], roomName: null })), rooms: ROOMS, labels: LABELS, takenNames: [] }), []);
  const typical = typicalEquipmentQuantities();
  assert.equal(typical.refrigerator, 1);
  assert.equal(typical.freezer, 1);
  assert.equal(typical.fryer + typical.uv_lamp + typical.oven + typical.dishwasher, 0);
});

test("помещение по умолчанию: по названию, затем по виду, иначе первое", () => {
  assert.equal(guessRoom("refrigerator", ROOMS), "Холодный цех");
  assert.equal(guessRoom("freezer", ROOMS), "Склад");
  assert.equal(guessRoom("fryer", ROOMS), "Горячий цех");
  assert.equal(guessRoom("dishwasher", ROOMS), "Мойка");
  assert.equal(guessRoom("dishwasher", [{ name: "Цех", kind: "production" }]), "Цех");
  assert.equal(guessRoom("refrigerator", []), null);
});

test("своё помещение: без пустых и повторов (регистр не важен)", () => {
  assert.equal(addCustomRoom(ROOMS, "  "), null);
  assert.equal(addCustomRoom(ROOMS, "склад"), null);
  assert.deepEqual(addCustomRoom(ROOMS, "  Кондитерский   цех ")?.at(-1), { name: "Кондитерский цех", kind: "other" });
});

test("названия оборудования — следующий свободный номер в организации", () => {
  assert.deepEqual(nextEquipmentNames("Холодильник", 2, []), ["Холодильник 1", "Холодильник 2"]);
  assert.deepEqual(nextEquipmentNames("Холодильник", 2, ["холодильник 1", "Холодильник 3"]), ["Холодильник 2", "Холодильник 4"]);
  assert.deepEqual(nextEquipmentNames("Печь", 0, []), []);
});

test("план оборудования: количество, помещение из списка, типовые нормы, порядок набора", () => {
  const plan = planEquipment({
    rows: [
      { type: "uv_lamp", quantity: 1, roomName: "Холодный цех" },
      { type: "refrigerator", quantity: 2, roomName: "холодный цех" },
      { type: "freezer", quantity: 1, roomName: "Склад" },
      { type: "fryer", quantity: 0, roomName: "Горячий цех" },
      { type: "oven", quantity: 1, roomName: "Нет такого" },
    ],
    rooms: ROOMS,
    labels: LABELS,
    takenNames: ["Холодильник 1"],
  });
  assert.deepEqual(plan, [
    { name: "Холодильник 2", type: "refrigerator", roomName: "Холодный цех", tempMin: 2, tempMax: 6 },
    { name: "Холодильник 3", type: "refrigerator", roomName: "Холодный цех", tempMin: 2, tempMax: 6 },
    { name: "Морозильник 1", type: "freezer", roomName: "Склад", tempMin: -24, tempMax: -18 },
    { name: "УФ-лампа 1", type: "uv_lamp", roomName: "Холодный цех" },
  ]);
  // Без помещений оборудование не ставится; количество ограничено.
  assert.deepEqual(planEquipment({ rows: [{ type: "refrigerator", quantity: 3, roomName: null }], rooms: [], labels: LABELS, takenNames: [] }), []);
  assert.equal(
    planEquipment({ rows: [{ type: "oven", quantity: 500, roomName: "Мойка" }], rooms: ROOMS, labels: LABELS, takenNames: [] }).length,
    WIZARD_MAX_QUANTITY,
  );
});
import { defaultRoomSelection, typicalRoomsForCategory } from "./point-wizard";

test("category defaults match the selected industry and contain valid room kinds", () => {
  const expected = {
    food: ["hot", "cold", "storage", "wash", "hall"],
    medical: ["reception", "treatment", "sterilization", "storage"],
    consumer: ["reception", "service", "storage"],
    sport: ["training", "changing", "shower", "storage"],
  } as const;
  for (const category of Object.keys(expected) as Array<keyof typeof expected>) {
    const selection = defaultRoomSelection(category);
    assert.deepEqual(typicalRoomsForCategory(category).filter(room => selection[room.key]).map(room => room.key), expected[category]);
    for (const room of typicalRoomsForCategory(category)) assert.ok(isRoomKind(room.kind));
    if (category !== "food") assert.equal(selection.hot || selection.cold || selection.bar, false);
    selection.storage = false;
    assert.equal(defaultRoomSelection(category).storage, true);
  }
  assert.deepEqual(typicalRoomsForCategory(null), []);
  assert.ok(Object.values(defaultRoomSelection(null)).every(value => !value));
});
