import assert from "node:assert/strict";
import test from "node:test";

import { kioskBuildingColumns, kioskBuildingIds, kioskInspectionBuilding } from "./kiosk-points";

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
