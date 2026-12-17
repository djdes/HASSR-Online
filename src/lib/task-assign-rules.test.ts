import { test } from "node:test";
import assert from "node:assert/strict";
import { decideTaskAssignment } from "@/lib/task-assign-rules";

const admin = { id: "boss", role: "manager", permissionPreset: "admin" };
const cook = { id: "cook-1", jobPositionId: "pos-cook", permissionPreset: null };

test("an observer gets no task — they only look", () => {
  const decision = decideTaskAssignment({
    actor: admin,
    target: { ...cook, id: "obs-1", permissionPreset: "observer" },
    journalCode: "hygiene",
    scope: null,
  });
  assert.equal(!decision.ok && decision.code, "TARGET_OBSERVER");
});

test("a deactivated or dismissed person gets no task", () => {
  const off = decideTaskAssignment({ actor: admin, target: { ...cook, isActive: false }, journalCode: "hygiene", scope: null });
  assert.equal(!off.ok && off.code, "TARGET_INACTIVE");
  const archived = decideTaskAssignment({
    actor: admin,
    target: { ...cook, isActive: true, archivedAt: new Date("2026-12-01T00:00:00Z") },
    journalCode: "hygiene",
    scope: null,
  });
  assert.equal(!archived.ok && archived.code, "TARGET_INACTIVE");
});

test("an active cook still gets the task", () => {
  assert.deepEqual(
    decideTaskAssignment({ actor: admin, target: { ...cook, isActive: true, archivedAt: null }, journalCode: "hygiene", scope: null }),
    { ok: true, unrestricted: true },
  );
});
