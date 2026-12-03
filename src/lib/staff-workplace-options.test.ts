import assert from "node:assert/strict";
import test from "node:test";
import { staffWorkplaceOptions, toggleStaffWorkplace, staffPrimaryAfterSelection } from "./staff-workplace-options";

const office = { id: "office", name: "Office", kind: "office", address: null };
const a = { id: "a", name: "Object A", kind: "point", address: null };
const b = { id: "b", name: "Object B", address: null };
const buildings = [office, a, b];

test("only physical objects are assignable, including a single object", () => {
  assert.deepEqual(staffWorkplaceOptions([office, a], []).objects, [a]);
  assert.deepEqual(staffWorkplaceOptions([a], []).objects, [a]);
  assert.deepEqual(staffWorkplaceOptions([office], []).objects, []);
  assert.deepEqual(staffWorkplaceOptions(buildings, []).objects, [a, b]);
});
test("opening old administrative assignments never turns them into All objects", () => {
  const value = Object.freeze([office.id]);
  const options = staffWorkplaceOptions(buildings, value);
  assert.equal(options.all, false);
  assert.equal(options.administrative, true);
  assert.deepEqual(options.selectedIds, []);
  assert.deepEqual(value, [office.id]);
});
test("explicit selection removes office and stale ids, while preserving other selected objects", () => {
  assert.deepEqual(toggleStaffWorkplace(buildings, ["office", "missing"], "a"), ["a"]);
  assert.deepEqual(toggleStaffWorkplace(buildings, ["office", "a", "missing"], "b"), ["a", "b"]);
  assert.deepEqual(toggleStaffWorkplace(buildings, ["a", "a", "missing"], "a"), []);
  assert.deepEqual(toggleStaffWorkplace(buildings, ["a"], "b"), ["a", "b"]);
});
test("an invalid or office target cannot replace an assignment", () => {
  assert.deepEqual(toggleStaffWorkplace(buildings, ["a"], "office"), ["a"]);
  assert.deepEqual(toggleStaffWorkplace(buildings, ["office"], "unknown"), ["office"]);
});
test("stale assignments are explained without silently granting everywhere", () => {
  const options = staffWorkplaceOptions(buildings, ["removed"]);
  assert.equal(options.all, false);
  assert.equal(options.unavailable, true);
});
test("primary assignment is cleared only for a removed visible object", () => {
  assert.equal(staffPrimaryAfterSelection(buildings, ["b"], "a"), null);
  assert.equal(staffPrimaryAfterSelection(buildings, ["a", "b"], "a"), "a");
  assert.equal(staffPrimaryAfterSelection([a], [], "hidden-object"), "hidden-object");
});
