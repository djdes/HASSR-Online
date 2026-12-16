import { test } from "node:test";
import assert from "node:assert/strict";
import { getAssignableJournalCodes, type ManagerScope } from "@/lib/manager-scope";

function scope(codes: string[]): ManagerScope {
  return {
    viewMode: "all",
    viewUserIds: [],
    viewJobPositionIds: [],
    assignableJournalCodes: codes,
  } as unknown as ManagerScope;
}

test("getAssignableJournalCodes: scope list and allowed list give their intersection", () => {
  assert.deepEqual(getAssignableJournalCodes(scope(["a", "b"]), ["b", "c"]), ["b"]);
});

test("getAssignableJournalCodes: never more than allowed, even with no overlap", () => {
  assert.deepEqual(getAssignableJournalCodes(scope(["a"]), ["b"]), []);
});

test("getAssignableJournalCodes: empty scope list follows allowed; null allowed follows scope", () => {
  assert.deepEqual(getAssignableJournalCodes(scope([]), ["b"]), ["b"]);
  assert.equal(getAssignableJournalCodes(null, null), null);
  assert.deepEqual(getAssignableJournalCodes(scope(["a"]), null), ["a"]);
});

import { managerScopeUserWhere } from "@/lib/manager-scope";

function view(viewMode: ManagerScope["viewMode"], extra: Partial<ManagerScope> = {}): ManagerScope {
  return {
    id: "s",
    managerId: "m",
    viewMode,
    viewJobPositionIds: [],
    viewUserIds: [],
    assignableJournalCodes: [],
    ...extra,
  };
}

test("managerScopeUserWhere: no scope or «all» → no filter", () => {
  assert.equal(managerScopeUserWhere(null, "m"), null);
  assert.equal(managerScopeUserWhere(view("all"), "m"), null);
});

test("managerScopeUserWhere: «none» → only the manager", () => {
  assert.deepEqual(managerScopeUserWhere(view("none"), "m"), { id: "m" });
});

test("managerScopeUserWhere: positions → the manager and people of those positions", () => {
  assert.deepEqual(managerScopeUserWhere(view("job_positions", { viewJobPositionIds: ["p1"] }), "m"), {
    OR: [{ id: "m" }, { jobPositionId: { in: ["p1"] } }],
  });
});

test("managerScopeUserWhere: specific people → those people and the manager", () => {
  assert.deepEqual(managerScopeUserWhere(view("specific_users", { viewUserIds: ["u1"] }), "m"), {
    id: { in: ["u1", "m"] },
  });
});
