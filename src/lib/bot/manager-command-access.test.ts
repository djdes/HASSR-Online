import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { botManagerSeesAllPeople, mayUseBotManagerCommands } from "@/lib/bot/manager-command-access";

const base = { isRoot: false, canManageSettings: false, permissionPreset: null, presetCapabilitiesJson: null };

test("ROOT always uses manager commands", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "cook", isRoot: true }), true);
});

test("managers and head chefs with their default role use them", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "manager" }), true);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "head_chef" }), true);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "owner" }), true);
});

test("«Разрешение менять настройки» counts as management", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "cook", canManageSettings: true }), true);
});

test("line staff without the permission get «not authorized»", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "cook" }), false);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "waiter", permissionPreset: "admin" }), false);
});

test("a manager restricted by role «Сотрудник» or «Наблюдатель» gets «not authorized»", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "manager", permissionPreset: "cook" }), false);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "manager", permissionPreset: "observer" }), false);
  assert.equal(
    mayUseBotManagerCommands({ ...base, role: "cook", canManageSettings: true, permissionPreset: "observer" }),
    false,
  );
});

test("org overrides of the role apply: staff.view taken away → no access", () => {
  assert.equal(
    mayUseBotManagerCommands({ ...base, role: "head_chef", presetCapabilitiesJson: { head_chef: ["stats.view"] } }),
    false,
  );
  assert.equal(
    mayUseBotManagerCommands({ ...base, role: "manager", permissionPreset: "cook", presetCapabilitiesJson: { cook: ["staff.view"] } }),
    true,
  );
});

test("botManagerSeesAllPeople: ROOT and «Администратор» skip the hierarchy, others follow it", () => {
  assert.equal(botManagerSeesAllPeople({ ...base, role: "cook", isRoot: true }), true);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "manager" }), true);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "cook", canManageSettings: true }), true);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "head_chef" }), false);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "manager", permissionPreset: "control_group" }), false);
  // «Администратор» — только роль «Администратор» (2026-12-18): настройка
  // организации не раздаёт admin.full другим ролям.
  assert.equal(
    botManagerSeesAllPeople({ ...base, role: "head_chef", presetCapabilitiesJson: { head_chef: ["staff.view", "admin.full"] } }),
    false,
  );
});

test("owner-stats resolves access with the helper and filters people lists by hierarchy (AC4)", () => {
  const src = readFileSync(path.join(process.cwd(), "src/lib/bot/handlers/owner-stats.ts"), "utf8");
  assert.match(src, /if \(!mayUseBotManagerCommands\(access\)\) return \{ user: null/);
  assert.match(src, /canManageSettings: true,\s*permissionPreset: true,/);
  assert.match(src, /organization: \{ select: \{ locale: true, presetCapabilitiesJson: true \} \}/);
  assert.match(src, /botManagerSeesAllPeople\(access\)\s*\? null\s*: managerScopeUserWhere\(await getManagerScope\(candidate\.id, candidate\.organizationId\), candidate\.id\)/);
  // /missing, /staff, /who_late: point scope and hierarchy together.
  const uses = src.match(/user: peopleWhere\(scope, people\)/g) ?? [];
  assert.equal(uses.length, 3);
});
