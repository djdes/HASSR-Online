import { test } from "node:test";
import assert from "node:assert/strict";
import { joinPositionAllowed, joinRoleFor, joinablePositions, type JoinLinkCreator } from "@/lib/join-position";

const director = { id: "p-dir", categoryKey: "management" };
const chef = { id: "p-chef", categoryKey: "management" };
const cook = { id: "p-cook", categoryKey: "staff" };

const manager: JoinLinkCreator = { role: "manager", isRoot: false, isActive: true, archivedAt: null, permissionPreset: null };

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
  assert.equal(joinRoleFor(director, { ...manager, role: "cook", isRoot: true }), "manager");
});

test("этап 3: ранг выписавшего — по «Роли»; прежняя галка настроек ничего не поднимает", () => {
  // Участник сети: дома заведующий («Роль» по домашней роли) — руководителя не выдаёт.
  assert.equal(joinRoleFor(director, { ...manager, role: "head_chef", permissionPreset: "head_chef" }), "head_chef");
  // Дома руководитель — выдаёт.
  assert.equal(joinRoleFor(director, { ...manager, role: "manager", permissionPreset: "admin" }), "manager");
  // Руководитель с «Ролью» «Наблюдатель» или «Контроль-группа» только смотрит.
  assert.equal(joinRoleFor(director, { ...manager, permissionPreset: "observer" }), "head_chef");
  assert.equal(joinRoleFor(director, { ...manager, permissionPreset: "control_group" }), "head_chef");
  // Повар (раньше — с галкой «Разрешение менять настройки») руководителя не выдаёт.
  assert.equal(joinRoleFor(director, { ...manager, role: "cook" }), "head_chef");
});

test("QR join route: no settings-flag lift, the creator's «Роль» (home «Роль» in a network) is passed", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("src/app/api/join/[token]/route.ts", "utf8");
  assert.doesNotMatch(src, /canManageSettings/);
  assert.match(src, /role: creatorElevated \? "manager" : creator\.role,/);
  assert.match(
    src,
    /permissionPreset: creatorElevated\s*\? null\s*: creatorMember\s*\? memberPresetFor\(\{ permissionPreset: creator\.permissionPreset, homeRole: creator\.role \}\)\s*: creator\.permissionPreset,/,
  );
});

test("a link from a dismissed, archived or unknown creator never gives the manager role", () => {
  assert.equal(joinRoleFor(director, { ...manager, isActive: false }), "head_chef");
  assert.equal(joinRoleFor(director, { ...manager, archivedAt: new Date("2026-12-01T00:00:00Z") }), "head_chef");
  assert.equal(joinRoleFor(director, null), "head_chef");
});
