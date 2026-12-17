import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionUserBlocked, shouldCacheSessionEntry } from "@/lib/session-version";

test("active person keeps the session", () => {
  assert.equal(sessionUserBlocked({ isActive: true, archivedAt: null }), false);
});

test("deactivated person loses the session", () => {
  assert.equal(sessionUserBlocked({ isActive: false, archivedAt: null }), true);
});

test("archived person loses the session even if still marked active", () => {
  assert.equal(sessionUserBlocked({ isActive: true, archivedAt: new Date("2026-12-01T00:00:00Z") }), true);
});

test("deleted person loses the session", () => {
  assert.equal(sessionUserBlocked(null), true);
});

test("a blocked person is not cached: after restoring they sign in at once", () => {
  assert.equal(shouldCacheSessionEntry({ blocked: true }), false);
  assert.equal(shouldCacheSessionEntry({ blocked: false }), true);
});
