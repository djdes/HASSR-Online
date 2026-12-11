import assert from "node:assert/strict";
import test from "node:test";

import { isTrashedObjectKind, OBJECT_TRASH_MAX_ITEMS, parseObjectTrashRequest } from "@/lib/object-trash";

test("object trash request: actions and kinds", () => {
  assert.deepEqual(parseObjectTrashRequest({ action: "trash", kind: "equipment", ids: ["a", "a", "b"] }), {
    ok: true,
    action: "trash",
    kind: "equipment",
    ids: ["a", "b"],
  });
  assert.deepEqual(parseObjectTrashRequest({ action: "restore", ids: ["t1"] }), {
    ok: true,
    action: "restore",
    kind: null,
    ids: ["t1"],
  });
  assert.deepEqual(parseObjectTrashRequest({ action: "empty", kind: "room" }), { ok: true, action: "empty", kind: "room", ids: [] });
  assert.deepEqual(parseObjectTrashRequest({ action: "empty" }), { ok: true, action: "empty", kind: null, ids: [] });
});

test("object trash request: rejects bad input", () => {
  for (const body of [
    null,
    [],
    { action: "drop", ids: ["a"] },
    { action: "trash", ids: ["a"] },
    { action: "trash", kind: "area", ids: ["a"] },
    { action: "restore", ids: [] },
    { action: "purge", ids: [""] },
    { action: "purge", ids: [42] },
    { action: "purge", ids: ["x".repeat(65)] },
    { action: "purge", ids: Array.from({ length: OBJECT_TRASH_MAX_ITEMS + 1 }, (_, i) => `id${i}`) },
  ]) {
    assert.equal(parseObjectTrashRequest(body).ok, false, JSON.stringify(body)?.slice(0, 60));
  }
});

test("object trash kinds", () => {
  assert.equal(isTrashedObjectKind("equipment"), true);
  assert.equal(isTrashedObjectKind("room"), true);
  assert.equal(isTrashedObjectKind("area"), false);
  assert.equal(isTrashedObjectKind(null), false);
});
