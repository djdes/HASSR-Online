import assert from "node:assert/strict";
import test from "node:test";

import { kioskBindingNames, kioskBuildingColumns, kioskBuildingIds, kioskEnrollBuildingIds, kioskInspectionBuilding } from "./kiosk-points";

test("объекты планшета: новый список, старая точка и вся организация", () => {
  assert.deepEqual(kioskBuildingIds({ buildingId: "a", buildingIds: ["a", "b", "a"] }), ["a", "b"]);
  assert.deepEqual(kioskBuildingIds({ buildingId: "a", buildingIds: [] }), ["a"]);
  assert.deepEqual(kioskBuildingIds({ buildingId: null, buildingIds: [] }), []);
  assert.deepEqual(kioskBuildingIds({ buildingId: null }), []);
});

test("запись выбора: первый объект — в старую колонку", () => {
  assert.deepEqual(kioskBuildingColumns(["b", "c", "b"]), { buildingId: "b", buildingIds: ["b", "c"] });
  assert.deepEqual(kioskBuildingColumns([]), { buildingId: null, buildingIds: [] });
});

test("проверка с планшета нескольких объектов — только на выбранный объект планшета", () => {
  assert.deepEqual(kioskInspectionBuilding([], "x"), { ok: true, buildingId: null });
  assert.deepEqual(kioskInspectionBuilding(["a"], null), { ok: true, buildingId: "a" });
  assert.deepEqual(kioskInspectionBuilding(["a", "b"], "b"), { ok: true, buildingId: "b" });
  assert.deepEqual(kioskInspectionBuilding(["a", "b"], "c"), { ok: false });
  assert.deepEqual(kioskInspectionBuilding(["a", "b"], null), { ok: false });
});

test("привязка на сайте: вся организация — пусто, у руководителя точки — его объекты", () => {
  const objectIds = ["a", "b", "c"];
  assert.deepEqual(kioskEnrollBuildingIds({ all: true }, { objectIds, pointScoped: false }), []);
  assert.deepEqual(kioskEnrollBuildingIds({ all: true }, { objectIds: ["a"], pointScoped: true }), ["a"]);
  // Порядок — как в списке объектов; чужие и лишние отметки не уходят.
  assert.deepEqual(kioskEnrollBuildingIds({ all: false, ids: ["c", "a", "x"] }, { objectIds, pointScoped: false }), ["a", "c"]);
  assert.equal(kioskEnrollBuildingIds({ all: false, ids: [] }, { objectIds, pointScoped: false }), null);
  assert.equal(kioskEnrollBuildingIds({ all: false, ids: ["x"] }, { objectIds, pointScoped: true }), null);
});

test("подпись привязки в списке планшетов", () => {
  const names = new Map([
    ["a", "Кухня"],
    ["b", "Склад"],
  ]);
  assert.equal(kioskBindingNames({ buildingId: null, buildingIds: [] }, names), null);
  assert.deepEqual(kioskBindingNames({ buildingId: "a", buildingIds: [] }, names), ["Кухня"]);
  assert.deepEqual(kioskBindingNames({ buildingId: "a", buildingIds: ["a", "b", "gone"] }, names), ["Кухня", "Склад"]);
});
