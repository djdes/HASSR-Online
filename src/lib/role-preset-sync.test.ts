import { test } from "node:test";
import assert from "node:assert/strict";

import {
  desiredRoleState,
  planOrgPresetSync,
  planRoleSync,
  summarizeRoleSync,
  type RoleSyncUser,
} from "@/lib/role-preset-sync";

function user(overrides: Partial<RoleSyncUser> & { id: string }): RoleSyncUser {
  return {
    organizationId: "org-1",
    role: "cook",
    permissionPreset: null,
    canManageSettings: false,
    qrAccess: true,
    isRoot: false,
    isActive: true,
    archivedAt: null,
    positionCategoryKey: "staff",
    ...overrides,
  };
}

const boss = user({ id: "boss", role: "manager", positionCategoryKey: "management" });

test("явная «Роль» — роль в базе по ней", () => {
  const fixes = planRoleSync({
    users: [
      boss,
      user({ id: "cook-admin", role: "cook", permissionPreset: "admin" }),
      user({ id: "mgr-cook", role: "manager", permissionPreset: "cook", positionCategoryKey: "management" }),
      user({ id: "chef-obs", role: "head_chef", permissionPreset: "observer", positionCategoryKey: "management" }),
      user({ id: "waiter-cashier", role: "waiter", permissionPreset: "cashier" }),
      user({ id: "plain", role: "cook" }),
    ],
    accountOwnerIds: new Set(),
  });
  const byId = new Map(fixes.map((fix) => [fix.id, fix]));
  assert.equal(byId.get("cook-admin")?.to.role, "manager");
  assert.equal(byId.get("mgr-cook")?.to.role, "cook");
  assert.equal(byId.get("chef-obs")?.to.role, "cook");
  assert.equal(byId.has("waiter-cashier"), false, "официант с «Кассиром» остаётся официантом");
  assert.equal(byId.has("plain"), false);
  assert.equal(byId.has("boss"), false);
  assert.ok(fixes.every((fix) => fix.roleChanged));
});

test("галка «Разрешение менять настройки» — это «Администратор»", () => {
  // На должности сотрудника — явная «Роль» «Администратор», иначе «по должности» вернула бы повара.
  const cook = desiredRoleState(user({ id: "c", canManageSettings: true }));
  assert.deepEqual(cook.state, { role: "manager", permissionPreset: "admin", canManageSettings: false, qrAccess: true });
  // Руководству дома галка ничего не добавляла: заведующий остаётся заведующим.
  const chef = desiredRoleState(user({ id: "h", role: "head_chef", canManageSettings: true, positionCategoryKey: "management" }));
  assert.deepEqual(chef.state, { role: "head_chef", permissionPreset: null, canManageSettings: false, qrAccess: true });
  const chefStaffPosition = desiredRoleState(user({ id: "h2", role: "head_chef", canManageSettings: true }));
  assert.deepEqual(chefStaffPosition.state, { role: "head_chef", permissionPreset: null, canManageSettings: false, qrAccess: true });
  // Явная «Роль» «Администратор» с галкой — руководитель.
  const explicitAdmin = desiredRoleState(user({ id: "a", role: "head_chef", canManageSettings: true, permissionPreset: "admin" }));
  assert.deepEqual(explicitAdmin.state, { role: "manager", permissionPreset: "admin", canManageSettings: false, qrAccess: true });
  // Явная «Роль» не из руководства решает: галка снимается, роль — по «Роли».
  const narrowed = desiredRoleState(user({ id: "n", role: "cook", canManageSettings: true, permissionPreset: "seller" }));
  assert.deepEqual(narrowed.state, { role: "cook", permissionPreset: "seller", canManageSettings: false, qrAccess: true });
  // У руководителя галка лишняя — просто снимается.
  const manager = desiredRoleState(user({ id: "m", role: "manager", canManageSettings: true, positionCategoryKey: "management" }));
  assert.deepEqual(manager.state, { role: "manager", permissionPreset: null, canManageSettings: false, qrAccess: true });
});

test("контроль-группа — без QR", () => {
  const cg = desiredRoleState(user({ id: "cg", role: "manager", permissionPreset: "control_group", positionCategoryKey: "management" }));
  assert.deepEqual(cg.state, { role: "cook", permissionPreset: "control_group", canManageSettings: false, qrAccess: false });
});

test("владелец аккаунта — всегда «Администратор»", () => {
  // Явная «Роль» не из руководства — снимается, роль руководителя остаётся.
  const owner = user({ id: "owner", role: "manager", permissionPreset: "cook", positionCategoryKey: "management" });
  const [fix] = planRoleSync({ users: [boss, owner], accountOwnerIds: new Set(["owner"]) });
  assert.equal(fix.id, "owner");
  assert.equal(fix.to.role, "manager");
  assert.equal(fix.to.permissionPreset, null);
  assert.equal(fix.roleChanged, false);
  assert.ok(fix.reasons.includes("owner"));
  // «Заведующий / Шеф» у владельца — тоже снимается, хотя заведующий — руководство (ревью 2026-12-18).
  const chefOwner = user({ id: "o2", role: "manager", permissionPreset: "head_chef", positionCategoryKey: "management" });
  const [chefFix] = planRoleSync({ users: [boss, chefOwner], accountOwnerIds: new Set(["o2"]) });
  assert.deepEqual(chefFix.to, { role: "manager", permissionPreset: null, canManageSettings: false, qrAccess: true });
  // Владелец в контроль-группе: «Роль» снимается, QR как был.
  const cgOwner = user({ id: "o3", role: "manager", permissionPreset: "control_group", positionCategoryKey: "management" });
  const [cgFix] = planRoleSync({ users: [boss, cgOwner], accountOwnerIds: new Set(["o3"]) });
  assert.deepEqual(cgFix.to, { role: "manager", permissionPreset: null, canManageSettings: false, qrAccess: true });
  // Владелец с ролью заведующего без «Роли» — роль руководителя.
  const legacyOwner = user({ id: "o4", role: "head_chef", positionCategoryKey: "management" });
  const [legacyFix] = planRoleSync({ users: [legacyOwner], accountOwnerIds: new Set(["o4"]) });
  assert.equal(legacyFix.to.role, "manager");
  assert.ok(legacyFix.roleChanged);
  // Владелец, у которого всё так, не трогается.
  assert.deepEqual(planRoleSync({ users: [boss], accountOwnerIds: new Set(["boss"]) }), []);
});

test("организацию без живого руководителя не оставляем", () => {
  const onlyManager = user({ id: "m1", role: "manager", permissionPreset: "observer", positionCategoryKey: "management" });
  const archivedManager = user({ id: "m0", role: "manager", archivedAt: new Date("2026-01-01"), positionCategoryKey: "management" });
  // Остаётся как был: роль руководителя и своя «Роль». «Администратора»
  // (сброс «Роли» на «по должности») ему никто не выдавал.
  assert.deepEqual(planRoleSync({ users: [onlyManager, archivedManager], accountOwnerIds: new Set() }), []);
  // С галкой снимается только галка.
  const flagged = { ...onlyManager, permissionPreset: "control_group", qrAccess: false, canManageSettings: true };
  const fixes = planRoleSync({ users: [flagged, archivedManager], accountOwnerIds: new Set() });
  assert.equal(fixes.length, 1);
  assert.deepEqual(fixes[0].to, { role: "manager", permissionPreset: "control_group", canManageSettings: false, qrAccess: false });
  assert.equal(fixes[0].roleChanged, false);
  assert.ok(fixes[0].reasons.includes("guard"));
  // Другая организация, где руководитель остаётся, — понижение проходит.
  const other = planRoleSync({
    users: [
      user({ id: "a", organizationId: "org-2", role: "manager", positionCategoryKey: "management" }),
      user({ id: "b", organizationId: "org-2", role: "manager", permissionPreset: "observer", positionCategoryKey: "management" }),
    ],
    accountOwnerIds: new Set(),
  });
  assert.equal(other[0].to.role, "cook");
});

test("ROOT не трогаем, повторный прогон ничего не меняет", () => {
  assert.deepEqual(planRoleSync({ users: [user({ id: "r", isRoot: true, canManageSettings: true })], accountOwnerIds: new Set() }), []);
  const users = [boss, user({ id: "x", role: "manager", permissionPreset: "cook" }), user({ id: "y", canManageSettings: true })];
  const first = planRoleSync({ users, accountOwnerIds: new Set() });
  const applied = users.map((u) => {
    const fix = first.find((f) => f.id === u.id);
    return fix ? { ...u, ...fix.to } : u;
  });
  assert.deepEqual(planRoleSync({ users: applied, accountOwnerIds: new Set() }), []);
});

test("настройка организации: admin.full только у «Администратора»", () => {
  const fixes = planOrgPresetSync([
    { id: "o1", presetCapabilitiesJson: { head_chef: ["staff.view", "admin.full"], admin: ["admin.full"] } },
    { id: "o2", presetCapabilitiesJson: { head_chef: ["staff.view"] } },
    { id: "o3", presetCapabilitiesJson: null },
  ]);
  assert.equal(fixes.length, 1);
  assert.deepEqual(fixes[0].to, { head_chef: ["staff.view"], admin: ["admin.full"] });
});

test("итог для лога — только числа", () => {
  const fixes = planRoleSync({
    users: [boss, user({ id: "c", canManageSettings: true }), user({ id: "cg", permissionPreset: "control_group" })],
    accountOwnerIds: new Set(),
  });
  assert.deepEqual(summarizeRoleSync(fixes), { "cook->manager": 1, "flag-off": 1, "qr-off": 1 });
});
