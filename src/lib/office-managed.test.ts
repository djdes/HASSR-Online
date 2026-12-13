import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedBuildingsForUser,
  cleanManagedBuildingIds,
  pointScopeForUser,
  receivesPlaceEvent,
  resolveActiveBuilding,
  scopeBuildingIds,
  workBuildingsForUser,
} from "./building-scope";
import { MANAGED_CHANGE_ERRORS, managedChangeRefusal, sameIdSet } from "./office-managed";

/**
 * «В офисе все руководители объектов» (2026-12-13): сотрудник офиса с объектами
 * руководства видит, ведёт и получает уведомления только по ним, а работает
 * по-прежнему в офисе. Спека: .agent/tasks/office-managed-objects-2026-12-13/spec.md
 */
const office = { id: "office", name: "Офис", address: null, kind: "office" };
const a = { id: "a", name: "Кафе", address: null, kind: "point" };
const b = { id: "b", name: "Бар", address: null, kind: "point" };
const c = { id: "c", name: "Блинная", address: null, kind: "point" };
const buildings = [office, a, b, c];

test("scopeBuildingIds: office + managed objects → the objects; everything else unchanged", () => {
  assert.deepEqual(scopeBuildingIds(buildings, ["office"], ["a", "b"]), ["a", "b"]);
  assert.deepEqual(scopeBuildingIds(buildings, ["office"], []), ["office"]);
  assert.deepEqual(scopeBuildingIds(buildings, ["office"], undefined), ["office"]);
  // Only deleted objects left — manages everything, like the rest of the place rules.
  assert.deepEqual(scopeBuildingIds(buildings, ["office"], ["gone"]), ["office"]);
  // The office itself never counts as a managed object.
  assert.deepEqual(scopeBuildingIds(buildings, ["office"], ["office", "c"]), ["c"]);
  // Not in the office — managed ids are ignored.
  assert.deepEqual(scopeBuildingIds(buildings, ["a"], ["b"]), ["a"]);
  assert.deepEqual(scopeBuildingIds(buildings, [], ["b"]), []);
});

test("an office manager of two objects is a point manager of those objects", () => {
  const ids = scopeBuildingIds(buildings, ["office"], ["a", "b"]);
  assert.deepEqual(pointScopeForUser({ enabled: true, buildings, userBuildingIds: ids }), ["a", "b"]);
  assert.deepEqual(
    allowedBuildingsForUser(buildings, ids).map((building) => building.id),
    ["a", "b"],
  );
  const context = resolveActiveBuilding({
    enabled: true,
    buildings,
    userBuildingIds: ids,
    cookieBuildingId: "c",
    fullAccess: true,
  });
  assert.equal(context.canViewOrganization, false, "no «Вся организация» for an object manager");
  assert.deepEqual(context.buildings.map((building) => building.id), ["a", "b"]);
  assert.equal(context.activeBuildingId, "a", "a foreign object in the cookie falls back to his own");
  // Company-wide office staff keep the whole company.
  assert.equal(pointScopeForUser({ enabled: true, buildings, userBuildingIds: ["office"] }), null);
});

test("work does not change: an office manager still works only in the office", () => {
  // Work rules read buildingIds as stored — the office — not the managed objects.
  assert.deepEqual(workBuildingsForUser(buildings, ["office"]).map((building) => building.id), ["office"]);
});

test("notifications: events of managed objects only, no company-wide summary", () => {
  const place = { enabled: true, buildings };
  const ids = scopeBuildingIds(buildings, ["office"], ["a"]);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ids, buildingId: "a" }), true);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ids, buildingId: "b" }), false);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ids, buildingId: null }), false);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ids, buildingId: "a", onlyPlace: true }), true);
  // Company-wide office: every object and the summary, but not the per-object reminders.
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ["office"], buildingId: "b" }), true);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ["office"], buildingId: null }), true);
  assert.equal(receivesPlaceEvent({ ...place, userBuildingIds: ["office"], buildingId: "b", onlyPlace: true }), false);
});

test("cleanManagedBuildingIds keeps real objects of an office employee only", () => {
  assert.deepEqual(cleanManagedBuildingIds(buildings, ["office"], ["a", "office", "gone", "a", "c"]), ["a", "c"]);
  assert.deepEqual(cleanManagedBuildingIds(buildings, ["a"], ["b"]), []);
  assert.deepEqual(cleanManagedBuildingIds(buildings, [], ["b"]), []);
});

test("managed objects: not for yourself, and the account owner stays company-wide", () => {
  assert.equal(managedChangeRefusal({ before: [], after: ["a"], isSelf: true, isAccountOwner: false }), "self");
  assert.equal(managedChangeRefusal({ before: ["a"], after: ["a", "b"], isSelf: true, isAccountOwner: false }), "self");
  assert.equal(managedChangeRefusal({ before: ["a"], after: ["a"], isSelf: true, isAccountOwner: true }), null);
  assert.equal(managedChangeRefusal({ before: [], after: ["a"], isSelf: false, isAccountOwner: true }), "accountOwner");
  assert.equal(managedChangeRefusal({ before: ["a"], after: [], isSelf: false, isAccountOwner: true }), null);
  assert.equal(managedChangeRefusal({ before: [], after: ["a"], isSelf: false, isAccountOwner: false }), null);
  assert.ok(sameIdSet(["a", "b"], ["b", "a"]));
  assert.ok(!sameIdSet(["a"], ["a", "b"]));
});

test("refusal texts are mapped to translations in the staff dialog", async () => {
  const { staffApiErrorKey } = await import("../components/staff/staff-api-error");
  assert.equal(staffApiErrorKey(MANAGED_CHANGE_ERRORS.self), "cannotChangeOwnManaged");
  assert.equal(staffApiErrorKey(MANAGED_CHANGE_ERRORS.accountOwner), "accountOwnerCompanyWide");
});
