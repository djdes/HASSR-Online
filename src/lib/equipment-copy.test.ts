import assert from "node:assert/strict";
import { test } from "node:test";

import { planEquipmentCopy } from "@/lib/equipment-copy";

const units = [
  { id: "u1", name: "ШХ-1 Овощи, фрукты", areaName: "Кухня" },
  { id: "u2", name: "УФ-лампа", areaName: "Кухня" },
  { id: "u3", name: "Морозильник", areaName: "Склад" },
  { id: "u4", name: "Холодильник бара", areaName: "Бар" },
];

test("одноимённые помещения нового объекта: цех — по цеху, иначе по помещению", () => {
  const plan = planEquipmentCopy({
    units,
    targetBuildingId: "b2",
    targetAreas: [{ id: "a-kitchen", name: "кухня " }],
    targetRooms: [
      { id: "r-kitchen", name: "Кухня" },
      { id: "r-store", name: "Склад" },
    ],
    existing: [{ id: "e1", name: "ШХ-1 Овощи, фрукты", buildingId: "b1" }],
    perObject: true,
  });
  assert.deepEqual(
    plan.create.map((item) => [item.unit.id, item.place]),
    [
      ["u1", { areaId: "a-kitchen" }],
      ["u2", { areaId: "a-kitchen" }],
      ["u3", { roomId: "r-store" }],
    ],
  );
  assert.deepEqual(plan.duplicates, []);
  assert.deepEqual(plan.missingPlaces, ["Бар"]);
});

test("уже есть на объекте или общее — пропуск; журналы не по объектам — сталкивается всё", () => {
  const base = {
    units: units.slice(0, 3),
    targetBuildingId: "b2",
    targetAreas: [],
    targetRooms: [
      { id: "r-kitchen", name: "Кухня" },
      { id: "r-store", name: "Склад" },
    ],
  };
  const perObject = planEquipmentCopy({
    ...base,
    existing: [
      { id: "e1", name: "шх-1  овощи, фрукты", buildingId: "b2" },
      { id: "e2", name: "УФ-лампа", buildingId: null },
      { id: "e3", name: "Морозильник", buildingId: "b1" },
    ],
    perObject: true,
  });
  assert.deepEqual(perObject.duplicates.map((unit) => unit.id), ["u1", "u2"]);
  assert.deepEqual(perObject.create.map((item) => item.unit.id), ["u3"]);

  const shared = planEquipmentCopy({
    ...base,
    existing: [{ id: "e3", name: "Морозильник", buildingId: null }],
    perObject: false,
  });
  assert.deepEqual(shared.duplicates.map((unit) => unit.id), ["u3"]);
});

test("две одноимённые единицы источника — копируется одна", () => {
  const plan = planEquipmentCopy({
    units: [
      { id: "u1", name: "Холодильник", areaName: "Кухня" },
      { id: "u2", name: "Холодильник", areaName: "Кухня" },
    ],
    targetBuildingId: "b2",
    targetAreas: [],
    targetRooms: [{ id: "r1", name: "Кухня" }],
    existing: [],
    perObject: true,
  });
  assert.deepEqual(plan.create.map((item) => item.unit.id), ["u1"]);
  assert.deepEqual(plan.duplicates.map((unit) => unit.id), ["u2"]);
});
