import { test } from "node:test";
import assert from "node:assert/strict";
import { joinPositionAllowed, joinRoleFor, joinablePositions, type JoinLinkCreator } from "@/lib/join-position";

const director = { id: "p-dir", categoryKey: "management" };
const chef = { id: "p-chef", categoryKey: "management" };
const cook = { id: "p-cook", categoryKey: "staff" };

const manager: JoinLinkCreator = { role: "manager", isRoot: false, isActive: true, archivedAt: null, canManageSettings: false };

test("the QR form lists staff positions and only the suggested management one", () => {
  assert.deepEqual(joinablePositions([director, chef, cook], null), [cook]);
  assert.deepEqual(joinablePositions([director, chef, cook], "p-chef"), [chef, cook]);
  assert.deepEqual(joinablePositions([director, chef, cook], "p-cook"), [cook]);
});

test("a management position is accepted only when the link suggests it", () => {
  assert.equal(joinPositionAllowed(cook, null), true);
  assert.equal(joinPositionAllowed(director, null), false);
  assert.equal(joinPositionAllowed(director, "p-chef"), false);
  assert.equal(joinPositionAllowed(director, "p-dir"), true);
});

test("role: staff → cook; management → manager only from a creator who may grant it", () => {
  assert.equal(joinRoleFor(cook, manager), "cook");
  assert.equal(joinRoleFor(director, manager), "manager");
  assert.equal(joinRoleFor(director, { ...manager, role: "owner" }), "manager");
  assert.equal(joinRoleFor(director, { ...manager, role: "head_chef" }), "head_chef");
  assert.equal(joinRoleFor(director, { ...manager, role: "cook", canManageSettings: true }), "manager");
  // Главный повар с «Разрешением менять настройки» руководителя не выдаёт — как в сессии.
  assert.equal(joinRoleFor(director, { ...manager, role: "head_chef", canManageSettings: true }), "head_chef");
  assert.equal(joinRoleFor(director, { ...manager, role: "cook", isRoot: true }), "manager");
});

test("a link from a dismissed, archived or unknown creator never gives the manager role", () => {
  assert.equal(joinRoleFor(director, { ...manager, isActive: false }), "head_chef");
  assert.equal(joinRoleFor(director, { ...manager, archivedAt: new Date("2026-12-01T00:00:00Z") }), "head_chef");
  assert.equal(joinRoleFor(director, null), "head_chef");
});
