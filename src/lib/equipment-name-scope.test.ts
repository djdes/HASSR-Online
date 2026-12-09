import assert from "node:assert/strict";
import { test } from "node:test";

import { hasEquipmentNameClash, namesSeenByNewObject, type EquipmentNameEntry } from "@/lib/equipment-name-scope";

// МАУ «КП «ДК»: 17 детских садов и школ, холодильники названы одинаково.
const DS1 = "ds1";
const DS97 = "ds97";
const UNITS: EquipmentNameEntry[] = [
  { id: "a", name: "ШХ-1 Овощи, Фрукты", buildingId: DS1 },
  { id: "b", name: "ШХ-2 Молочная продукция, п/ф", buildingId: DS1 },
  { id: "c", name: "Термометр склада", buildingId: null },
];

test("одинаковое название на другом объекте — не дубль", () => {
  assert.equal(hasEquipmentNameClash(UNITS, { name: "ШХ-1 Овощи, фрукты", buildingId: DS97 }), false);
});

test("на том же объекте — дубль (регистр и лишние пробелы не важны)", () => {
  assert.equal(hasEquipmentNameClash(UNITS, { name: "  шх-1   овощи, фрукты ", buildingId: DS1 }), true);
});

test("общее оборудование (без объекта) видно везде — дубль с любым объектом", () => {
  assert.equal(hasEquipmentNameClash(UNITS, { name: "Термометр склада", buildingId: DS97 }), true);
  assert.equal(hasEquipmentNameClash(UNITS, { name: "ШХ-1 Овощи, фрукты", buildingId: null }), true);
});

test("журналы общие (объекты не разделены) — все без объекта, любой повтор — дубль", () => {
  const shared = UNITS.map((unit) => ({ ...unit, buildingId: null }));
  assert.equal(hasEquipmentNameClash(shared, { name: "ШХ-1 Овощи, фрукты", buildingId: DS97 }), true);
});

test("правка своей единицы без смены названия — не дубль", () => {
  assert.equal(hasEquipmentNameClash(UNITS, { name: "ШХ-1 Овощи, Фрукты", buildingId: DS1, excludeId: "a" }), false);
});

test("пустое название не проверяется", () => {
  assert.equal(hasEquipmentNameClash(UNITS, { name: "   ", buildingId: DS1 }), false);
});

test("новый объект видит только общее оборудование", () => {
  assert.deepEqual(namesSeenByNewObject(UNITS), ["Термометр склада"]);
});
