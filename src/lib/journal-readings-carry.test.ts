import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { buildClimateConfigFromRooms } from "./climate-document";
import { buildColdEquipmentConfigFromEquipment } from "./cold-equipment-document";
import { inheritReadingsFromPrevious } from "./journal-readings-carry";

const FRIDGES = [
  { id: "eq-1", name: "Холодильник 1", type: "refrigerator", tempMin: 2, tempMax: 6 },
  { id: "eq-2", name: "Морозильник", type: "freezer", tempMin: -18, tempMax: -14 },
  { id: "eq-3", name: "Новый холодильник", type: "refrigerator", tempMin: 2, tempMax: 6 },
];

describe("число замеров переходит в новый документ", () => {
  it("холодильники: режим по оборудованию справочника, новое — по умолчанию", () => {
    const fresh = buildColdEquipmentConfigFromEquipment(FRIDGES);
    const previous = {
      equipment: [
        { id: "row-a", sourceEquipmentId: "eq-1", name: "Холодильник 1", readingMode: "twice" },
        { id: "row-b", sourceEquipmentId: "eq-2", name: "Морозильник", readingMode: "thrice" },
        { id: "row-c", sourceEquipmentId: "eq-removed", name: "Старый", readingMode: "twice" },
      ],
    };
    const next = inheritReadingsFromPrevious("cold_equipment_control", fresh, previous);
    assert.deepEqual(
      next.equipment.map((item) => [item.sourceEquipmentId, item.readingMode]),
      [
        ["eq-1", "twice"],
        ["eq-2", "thrice"],
        ["eq-3", "once"],
      ]
    );
    // Остальное в строке не меняется.
    assert.equal(next.equipment[0].min, 2);
    assert.equal(next.equipment[0].name, "Холодильник 1");
  });

  it("холодильники: ручная строка — по своему id; мусорный режим не переносится", () => {
    const config = {
      equipment: [
        { id: "manual-1", sourceEquipmentId: null, name: "Витрина", readingMode: "once" },
        { id: "manual-2", sourceEquipmentId: null, name: "Ларь", readingMode: "once" },
      ],
      skipWeekends: false,
    };
    const previous = {
      equipment: [
        { id: "manual-1", sourceEquipmentId: null, readingMode: "twice" },
        { id: "manual-2", sourceEquipmentId: null, readingMode: "four-times" },
      ],
    };
    const next = inheritReadingsFromPrevious("cold_equipment_control", config, previous);
    assert.deepEqual(next.equipment.map((item) => item.readingMode), ["twice", "once"]);
  });

  it("климат: сроки контроля прошлого документа", () => {
    const fresh = buildClimateConfigFromRooms([]);
    assert.deepEqual(fresh.controlTimes, ["10:00"]);
    const next = inheritReadingsFromPrevious("climate_control", fresh, {
      controlTimes: ["9:00", "18:00", "18:00", "мусор"],
    });
    assert.deepEqual(next.controlTimes, ["09:00", "18:00"]);
    assert.deepEqual(next.rooms, fresh.rooms);
  });

  it("без прошлой настройки и в других журналах — тот же объект", () => {
    const cold = buildColdEquipmentConfigFromEquipment(FRIDGES);
    assert.equal(inheritReadingsFromPrevious("cold_equipment_control", cold, null), cold);
    assert.equal(inheritReadingsFromPrevious("cold_equipment_control", cold, { equipment: [] }), cold);
    const climate = buildClimateConfigFromRooms([]);
    assert.equal(inheritReadingsFromPrevious("climate_control", climate, { controlTimes: [] }), climate);
    assert.equal(inheritReadingsFromPrevious("climate_control", climate, { controlTimes: ["10:00"] }), climate);
    const hygiene = { rows: [] };
    assert.equal(inheritReadingsFromPrevious("hygiene", hygiene, { controlTimes: ["09:00"] }), hygiene);
  });
});
