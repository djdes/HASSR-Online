import { test } from "node:test";
import assert from "node:assert/strict";

import { ALL_PRESETS, type PermissionPreset } from "@/lib/permission-presets";
import {
  autoPresetFor,
  autoRoleFor,
  decidePresetChange,
  roleForPreset,
  savedPresetChoice,
  shouldEndSessionAfterRoleChange,
} from "@/lib/staff-preset-change";

const manager = { id: "boss", role: "owner", permissionPreset: null };
const headChef = { id: "chef", role: "technologist", permissionPreset: null };

test("«Роль» → роль в базе: администратор — руководитель, шеф — шеф, остальные — не руководство", () => {
  const expected: Record<PermissionPreset, Record<string, string>> = {
    admin: { manager: "manager", head_chef: "manager", cook: "manager", waiter: "manager" },
    head_chef: { manager: "head_chef", head_chef: "head_chef", cook: "head_chef", waiter: "head_chef" },
    waiter: { manager: "waiter", head_chef: "waiter", cook: "waiter", waiter: "waiter" },
    cook: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
    seller: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
    cashier: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
    cleaner: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
    control_group: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
    observer: { manager: "cook", head_chef: "cook", cook: "cook", waiter: "waiter" },
  };
  for (const preset of ALL_PRESETS) {
    for (const [currentRole, role] of Object.entries(expected[preset])) {
      assert.equal(
        roleForPreset(preset, { currentRole, positionCategoryKey: "staff" }),
        role,
        `${preset} on ${currentRole}`
      );
    }
  }
  // Старые значения ролей читаются как новые.
  assert.equal(roleForPreset("cook", { currentRole: "operator", positionCategoryKey: null }), "cook");
  assert.equal(roleForPreset("observer", { currentRole: "owner", positionCategoryKey: null }), "cook");
});

test("«По должности»: роль из рубрики должности, шеф выдаёт руководство только до шефа", () => {
  // Не руководство на должности руководства (вернулся из контроль-группы) —
  // только до заведующего: «Администратора» выдают явно (ревью 2026-12-18).
  assert.equal(autoRoleFor({ currentRole: "cook", positionCategoryKey: "management" }), "head_chef");
  assert.equal(autoRoleFor({ currentRole: "manager", positionCategoryKey: "management" }), "manager");
  assert.equal(autoRoleFor({ currentRole: "head_chef", positionCategoryKey: "management" }), "head_chef");
  assert.equal(autoRoleFor({ currentRole: "manager", positionCategoryKey: "staff" }), "cook");
  assert.equal(autoRoleFor({ currentRole: "waiter", positionCategoryKey: "staff" }), "waiter");
  assert.equal(autoRoleFor({ currentRole: "cook", positionCategoryKey: "commission" }), "cook");
  // Без должности роль не меняется.
  assert.equal(autoRoleFor({ currentRole: "manager", positionCategoryKey: null }), "manager");
  assert.equal(autoRoleFor({ currentRole: "cook", positionCategoryKey: "management", actor: headChef }), "head_chef");
  assert.equal(autoRoleFor({ currentRole: "cook", positionCategoryKey: "management", actor: manager }), "head_chef");
  // Сжатие до шефа: руководитель на должности руководства остаётся
  // руководителем, но шеф «по должности» выдаёт только шефа.
  assert.equal(autoRoleFor({ currentRole: "manager", positionCategoryKey: "management", actor: manager }), "manager");
  assert.equal(autoRoleFor({ currentRole: "manager", positionCategoryKey: "management", actor: headChef }), "head_chef");
  assert.equal(roleForPreset(null, { currentRole: "cook", positionCategoryKey: "management", actor: headChef }), "head_chef");
  assert.equal(autoPresetFor({ currentRole: "manager", positionCategoryKey: "staff" }), "cook");
  assert.equal(autoPresetFor({ currentRole: "cook", positionCategoryKey: "management" }), "head_chef");
  assert.equal(autoPresetFor({ currentRole: "manager", positionCategoryKey: "management" }), "admin");
  assert.equal(autoPresetFor({ currentRole: "head_chef", positionCategoryKey: "management" }), "head_chef");
});

test("смена «Роли» возвращает новую роль в базе", () => {
  const cookOnStaff = { id: "c1", role: "cook", permissionPreset: null, positionCategoryKey: "staff" };
  const up = decidePresetChange({ actor: manager, target: cookOnStaff, preset: "admin" });
  assert.equal(up.ok && up.nextRole, "manager");
  assert.equal(up.ok && up.roleChanged, true);
  assert.equal(up.ok && up.effective, "admin");

  const managerOnMgmt = { id: "m2", role: "manager", permissionPreset: null, positionCategoryKey: "management" };
  const down = decidePresetChange({ actor: manager, target: managerOnMgmt, preset: "cook" });
  assert.equal(down.ok && down.nextRole, "cook");
  assert.equal(down.ok && down.effective, "cook");

  // Назад «по должности» — роль из рубрики, но «Администратора» побочным
  // действием не выдаём: из контроль-группы — заведующий.
  const back = decidePresetChange({
    actor: manager,
    target: { id: "m2", role: "cook", permissionPreset: "control_group", positionCategoryKey: "management" },
    preset: null,
  });
  assert.equal(back.ok && back.nextRole, "head_chef");
  assert.equal(back.ok && back.effective, "head_chef");

  const same = decidePresetChange({ actor: manager, target: { ...cookOnStaff, permissionPreset: "cook" }, preset: "cook" });
  assert.equal(same.ok && same.changed, false);
  assert.equal(same.ok && same.roleChanged, false);
});

test("«Администратора» выдаёт только тот, кто может дать роль руководителя", () => {
  // Этап 3: выдаёт «Администратор» по «Роли» (`canGrantManagerRole` =
  // `canAdministerOrganization`) — и шеф со старой ролью в базе, но с «Ролью» «Администратор».
  const chefAdmin = { ...headChef, orgPresetOverrides: null, permissionPreset: "admin" };
  const granted = decidePresetChange({
    actor: chefAdmin,
    target: { id: "c1", role: "cook", permissionPreset: null, positionCategoryKey: "staff" },
    preset: "admin",
  });
  assert.equal(granted.ok && granted.nextRole, "manager");
  // Партнёр «на просмотр» — не «Администратор»: отказ.
  const viewPartner = { id: "p1", role: "owner", permissionPreset: "admin", partnerAccess: { level: "view" } };
  const refused = decidePresetChange({
    actor: viewPartner,
    target: { id: "c1", role: "cook", permissionPreset: null, positionCategoryKey: "staff" },
    preset: "admin",
  });
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.status, 403);
  // Руководителя «Администратором» оставить можно — роль не растёт.
  const keep = decidePresetChange({
    actor: chefAdmin,
    target: { id: "m1", role: "manager", permissionPreset: null, positionCategoryKey: "management" },
    preset: "admin",
  });
  assert.equal(keep.ok, true);
});

test("себя из руководства не убрать, владелец аккаунта — всегда «Администратор»", () => {
  const self = decidePresetChange({
    actor: manager,
    target: { id: "boss", role: "manager", permissionPreset: null, positionCategoryKey: "management" },
    preset: "head_chef",
  });
  assert.equal(!self.ok && self.code, "SELF_LOCKOUT");
  const selfAdmin = decidePresetChange({
    actor: manager,
    target: { id: "boss", role: "manager", permissionPreset: null, positionCategoryKey: "management" },
    preset: "admin",
  });
  assert.equal(selfAdmin.ok, true);
  const owner = decidePresetChange({
    actor: manager,
    target: { id: "own", role: "manager", permissionPreset: null, positionCategoryKey: "management", isAccountOwner: true },
    preset: "cook",
  });
  assert.equal(!owner.ok && owner.code, "ACCOUNT_OWNER");
  assert.equal(!owner.ok && owner.error, "Владелец аккаунта — всегда «Администратор»");
  // «Заведующий / Шеф» для владельца — тоже нет: он ведёт тариф и настройки.
  const ownerChef = decidePresetChange({
    actor: manager,
    target: { id: "own", role: "manager", permissionPreset: null, positionCategoryKey: "management", isAccountOwner: true },
    preset: "head_chef",
  });
  assert.equal(!ownerChef.ok && ownerChef.code, "ACCOUNT_OWNER");
  const ownerAdmin = decidePresetChange({
    actor: manager,
    target: { id: "own", role: "manager", permissionPreset: "head_chef", positionCategoryKey: "management", isAccountOwner: true },
    preset: "admin",
  });
  assert.equal(ownerAdmin.ok, true);
  // Себя из руководства (до сотрудника) — тоже нет.
  const selfStaff = decidePresetChange({
    actor: manager,
    target: { id: "boss", role: "manager", permissionPreset: null, positionCategoryKey: "management" },
    preset: "cook",
  });
  assert.equal(selfStaff.ok, false);
});

test("тексты отказов говорят «роль», не «набор прав»", () => {
  const target = { id: "c1", role: "cook", permissionPreset: null };
  const notAdmin = decidePresetChange({ actor: { id: "x", role: "operator", permissionPreset: null }, target, preset: "cook" });
  const invalid = decidePresetChange({ actor: manager, target, preset: "superuser" });
  const root = decidePresetChange({ actor: manager, target: { ...target, isRoot: true }, preset: "cook" });
  for (const decision of [notAdmin, invalid, root]) {
    assert.equal(decision.ok, false);
    if (!decision.ok) assert.doesNotMatch(decision.error, /набор/);
  }
});

test("после смены роли другого человека его сессия заканчивается, свою — только у держателя старой галки", () => {
  const base = { roleChanged: true, targetId: "u-1", actorId: "u-2", settingsFlagDropped: false };
  assert.equal(shouldEndSessionAfterRoleChange(base), true);
  assert.equal(shouldEndSessionAfterRoleChange({ ...base, roleChanged: false }), false);
  assert.equal(shouldEndSessionAfterRoleChange({ ...base, actorId: "u-1" }), false);
  assert.equal(shouldEndSessionAfterRoleChange({ ...base, actorId: "u-1", settingsFlagDropped: true }), true);
  assert.equal(shouldEndSessionAfterRoleChange({ ...base, roleChanged: false, settingsFlagDropped: true }), false);
});

test("сохранённый выбор: «По должности» — только если должность даёт ту же роль", () => {
  // Явная «Роль» — она.
  assert.equal(savedPresetChoice({ role: "cook", permissionPreset: "cashier", positionCategoryKey: "staff" }), "cashier");
  // Роль совпадает с тем, что даёт должность, — «По должности».
  assert.equal(savedPresetChoice({ role: "cook", permissionPreset: null, positionCategoryKey: "staff" }), null);
  assert.equal(savedPresetChoice({ role: "manager", permissionPreset: null, positionCategoryKey: "management" }), null);
  assert.equal(savedPresetChoice({ role: "manager", permissionPreset: null, positionCategoryKey: null }), null);
  // Руководитель на рядовой должности (старые данные, владелец аккаунта) —
  // «Администратор», а не «По должности (Сотрудник)».
  assert.equal(savedPresetChoice({ role: "manager", permissionPreset: null, positionCategoryKey: "staff" }), "admin");
  assert.equal(savedPresetChoice({ role: "cook", permissionPreset: null, positionCategoryKey: "management" }), "cook");
  assert.equal(savedPresetChoice({ role: "manager", isRoot: true, permissionPreset: null, positionCategoryKey: "staff" }), null);
});
