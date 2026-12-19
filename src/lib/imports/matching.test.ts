import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, reviewEmployees, validateChoices, compatible } from "./matching";
const row = { id: "active", name: "Петров Петр", detail: "waiter" };
const previous = { ...row, id: "old", archived: true };
const target = { ...row, id: "user" };
test("Hold current and archived iiko cards even if only one status is previewed", () => {
  const base = {
    fullName: "Петров Пётр",
    position: null,
    hiredAt: null,
    dismissedAt: null,
    phone: null,
    archived: false,
    externalId: "active",
  };
  assert.deepEqual(
    [
      ...reviewEmployees([
        base,
        { ...base, archived: true, externalId: "old", fullName: " Петров  Петр " },
        { ...base, externalId: "api", fullName: "Пользователь API" },
      ]),
    ],
    ["active", "old", "api"],
  );
});
test("Require explicit retirement of the old card and disallow foreign targets", () => {
  const apply = (edits: Record<string, string>) =>
    validateChoices("staff", [row, previous], [target], { old: "user" }, edits);
  assert.throws(() => apply({ active: "user" }));
  assert.throws(() => apply({ old: "user" }));
  assert.throws(() => apply({ active: "foreign" }));
  assert.throws(() => apply({ outside: "-" }));
  assert.deepEqual(apply({ old: "-", active: "user" }), { old: "-", active: "user" });
  assert.deepEqual(apply({ old: "" }), {});
});
test("Product aliases require compatible kind and units without implicit conversion", () => {
  const p = { ...row, kind: "raw", unit: "кг" };
  const t = { ...target, kind: "raw", unit: "kg" };
  assert.ok(compatible(p, t));
  for (const wrong of [
    { ...t, unit: "g" },
    { ...t, unit: "" },
    { ...t, kind: "finished" },
  ]) {
    assert.throws(() => validateChoices("products", [p], [wrong], {}, { active: "user" }));
  }
  assert.deepEqual(
    validateChoices("products", [p, { ...p, id: "other" }], [t], { other: "user" }, { active: "user" }),
    { other: "user", active: "user" },
  );
});

test("Reconciliation separates missing, archived, suggested, skipped and local-only rows", () => {
  const rows = ["missing", "one", "two", "archived", "skip"].map((id) => ({ ...row, id, name: id }));
  const local = [
    { ...row, id: "1", name: "one" },
    { ...row, id: "2", name: "two" },
    { ...row, id: "3", name: "three" },
    { ...row, id: "4", name: "archived", archived: true },
  ];
  const before = { missing: "gone", two: "2", skip: "-" };
  const { entries, remaining } = reconcile("staff", rows, local, before);
  assert.deepEqual(
    entries.map((e) => e.status),
    ["missingLink", "suggested", "linkedOnly", "inactiveTarget", "skipRow"],
  );
  assert.deepEqual(
    remaining.map((r) => r.id),
    ["3"],
  );
  const next = validateChoices("staff", rows, local, before, { missing: "" });
  assert.equal(reconcile("staff", rows, local, next).entries[0].status, "unmatched");
  assert.throws(() => validateChoices("staff", rows, local, before, { missing: "4" }));
});
