import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { botManagerSeesAllPeople, botRightsFor, mayUseBotManagerCommands } from "@/lib/bot/manager-command-access";

const base = { isRoot: false, canManageSettings: false, permissionPreset: null, presetCapabilitiesJson: null };

test("ROOT always uses manager commands", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "cook", isRoot: true }), true);
});

test("managers and head chefs with their default role use them", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "manager" }), true);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "head_chef" }), true);
  assert.equal(mayUseBotManagerCommands({ ...base, role: "owner" }), true);
});

test("«Разрешение менять настройки» is ignored: management comes from role and «Роль» (P2-E)", () => {
  assert.equal(mayUseBotManagerCommands({ ...base, role: "cook", canManageSettings: true }), false);
  assert.equal(botRightsFor({ ...base, role: "cook", canManageSettings: true }).managesWorkspace, false);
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
  assert.equal(botManagerSeesAllPeople({ ...base, role: "cook", canManageSettings: true }), false);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "head_chef" }), false);
  assert.equal(botManagerSeesAllPeople({ ...base, role: "manager", permissionPreset: "control_group" }), false);
  // «Администратор» — только роль «Администратор» (2026-12-18): настройка
  // организации не раздаёт admin.full другим ролям.
  assert.equal(
    botManagerSeesAllPeople({ ...base, role: "head_chef", presetCapabilitiesJson: { head_chef: ["staff.view", "admin.full"] } }),
    false,
  );
});

test("owner-stats finds the person with the one lookup, decides by «Роль» and filters people lists by hierarchy (AC4)", () => {
  const src = readFileSync(path.join(process.cwd(), "src/lib/bot/handlers/owner-stats.ts"), "utf8");
  assert.match(src, /const candidate = await resolveLinkedTelegramUser\(chatId\);/);
  assert.match(src, /const rights = botRightsFor\(candidate\);\s*if \(!rights\.managerCommands\) return \{ user: null/);
  assert.match(src, /rights\.seesAllPeople\s*\? null\s*: managerScopeUserWhere\(await getManagerScope\(candidate\.id, candidate\.organizationId\), candidate\.id\)/);
  assert.doesNotMatch(src, /db\.user\.findFirst/);
  // /missing, /staff, /who_late: point scope and hierarchy together.
  const uses = src.match(/user: peopleWhere\(scope, people\)/g) ?? [];
  assert.equal(uses.length, 3);
});

test("botRightsFor: read-only people get no manager commands, no filling and the read-only home", () => {
  // Контроль-группа со старой ролью руководителя в базе.
  const controlGroup = botRightsFor({ ...base, role: "manager", permissionPreset: "control_group" });
  assert.deepEqual(controlGroup, {
    readOnly: true, observer: false, controlGroup: true, managesWorkspace: false,
    managerCommands: false, seesAllPeople: false, canFill: false, home: "readonly",
  });
  const observer = botRightsFor({ ...base, role: "owner", permissionPreset: "observer" });
  assert.equal(observer.readOnly, true);
  assert.equal(observer.observer, true);
  assert.equal(observer.managerCommands, false);
  assert.equal(observer.canFill, false);
  assert.equal(observer.home, "readonly");
  assert.equal(botRightsFor({ ...base, role: "cook", permissionPreset: "control_group" }).home, "readonly");
});

test("botRightsFor: ROOT is never read-only; head chef runs the workspace but follows the hierarchy", () => {
  const root = botRightsFor({ ...base, role: "cook", isRoot: true, permissionPreset: "control_group" });
  assert.equal(root.readOnly, false);
  assert.equal(root.managerCommands, true);
  assert.equal(root.seesAllPeople, true);
  assert.equal(root.home, "manager");
  const headChef = botRightsFor({ ...base, role: "head_chef" });
  assert.equal(headChef.managesWorkspace, true);
  assert.equal(headChef.managerCommands, true);
  assert.equal(headChef.seesAllPeople, false);
  assert.equal(headChef.home, "manager");
});

test("botRightsFor: line staff fill and get the staff home; a manager narrowed to «Сотрудник» too", () => {
  const cook = botRightsFor({ ...base, role: "cook" });
  assert.equal(cook.canFill, true);
  assert.equal(cook.managesWorkspace, false);
  assert.equal(cook.home, "staff");
  // Устаревший пресет «Администратор» при роли повара в базе — не руководство.
  assert.equal(botRightsFor({ ...base, role: "cook", permissionPreset: "admin" }).home, "staff");
  const narrowed = botRightsFor({ ...base, role: "manager", permissionPreset: "cook" });
  assert.equal(narrowed.managesWorkspace, true);
  assert.equal(narrowed.managerCommands, false);
  assert.equal(narrowed.home, "staff");
});

test("botRightsFor reads the organization's «Роли» overrides from the linked user row", () => {
  const user = { ...base, role: "manager", permissionPreset: "cook", presetCapabilitiesJson: undefined, organization: { presetCapabilitiesJson: { cook: ["staff.view"] } } };
  assert.equal(botRightsFor(user).managerCommands, true);
});

test("the bot decides rights with the shared actor builder", () => {
  const src = readFileSync(path.join(process.cwd(), "src/lib/bot/manager-command-access.ts"), "utf8");
  assert.match(src, /decideEffectiveActor\(/);
  assert.doesNotMatch(src, /canManageSettings === true/);
});
