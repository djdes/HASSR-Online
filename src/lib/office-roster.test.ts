import assert from "node:assert/strict";
import test from "node:test";

import { isOfficeLeader, managesPointFromOffice, officeCoverage } from "@/lib/office-roster";

const KNOWN = ["office", "p1", "p2"];

test("человек офиса — в «Руководстве» офиса", () => {
  assert.ok(isOfficeLeader({ role: "cook", buildingIds: ["office"] }, "office", KNOWN));
});

test("руководство всей компании (роль или должность руководства, без объектов) — тоже", () => {
  assert.ok(isOfficeLeader({ role: "owner", buildingIds: [] }, "office", KNOWN));
  assert.ok(isOfficeLeader({ role: "manager", buildingIds: [] }, "office", KNOWN));
  assert.ok(isOfficeLeader({ role: "cook", buildingIds: [], jobPosition: { categoryKey: "management" } }, "office", KNOWN));
  // Висящие id удалённых объектов не делают человека сотрудником объекта.
  assert.ok(isOfficeLeader({ role: "manager", buildingIds: ["deleted"] }, "office", KNOWN));
  // Офиса ещё нет — руководство всей компании всё равно видно.
  assert.ok(isOfficeLeader({ role: "manager", buildingIds: [] }, null, KNOWN));
});

test("руководитель объекта и линейные сотрудники — нет", () => {
  assert.ok(!isOfficeLeader({ role: "manager", buildingIds: ["p1"] }, "office", KNOWN));
  assert.ok(!isOfficeLeader({ role: "cook", buildingIds: [] }, "office", KNOWN));
  assert.ok(!isOfficeLeader({ role: "cook", buildingIds: ["p2"], jobPosition: { categoryKey: "staff" } }, "office", KNOWN));
});

const buildings = KNOWN.map((id) => ({ id, kind: id === "office" ? "office" : "point" }));

test("office: all includes future points, but never office or foreign IDs", () => {
  const director = { buildingIds: ["office"], managedBuildingIds: [] };
  const extended = [...buildings, { id: "p3", kind: "point" }];
  assert.equal(officeCoverage(extended, director), "all");
  assert.deepEqual(extended.filter((p) => managesPointFromOffice(extended, director, p.id)).map((p) => p.id), ["p1", "p2", "p3"]);
  assert.equal(managesPointFromOffice(extended, director, "other"), false);
  assert.deepEqual(director.buildingIds, ["office"]);
});

test("office: selected points, removed IDs and people working outside the office", () => {
  const manager = { buildingIds: ["office"], managedBuildingIds: ["p2", "removed", "office"] };
  assert.deepEqual(officeCoverage(buildings, manager), [buildings[2]]);
  assert.equal(managesPointFromOffice(buildings, manager, "p1"), false);
  assert.equal(managesPointFromOffice(buildings, manager, "p2"), true);
  assert.equal(officeCoverage(buildings, { ...manager, managedBuildingIds: ["removed"] }), "all");
  for (const buildingIds of [[], ["p1"]]) {
    assert.equal(officeCoverage(buildings, { ...manager, buildingIds }), null);
    assert.equal(managesPointFromOffice(buildings, { ...manager, buildingIds }, "p2"), false);
  }
});
