import assert from "node:assert/strict";
import test from "node:test";

import {
  canAccessWebPath,
  getBotMiniAppLabel,
  getWebHomeHref,
  hasFullWorkspaceAccess,
} from "@/lib/role-access";

test("hasFullWorkspaceAccess treats management and root as full-access users", () => {
  assert.equal(hasFullWorkspaceAccess({ role: "manager", isRoot: false }), true);
  assert.equal(
    hasFullWorkspaceAccess({ role: "head_chef", isRoot: false }),
    true
  );
  assert.equal(hasFullWorkspaceAccess({ role: "cook", isRoot: false }), false);
  assert.equal(hasFullWorkspaceAccess({ role: "waiter", isRoot: false }), false);
  assert.equal(hasFullWorkspaceAccess({ role: "cook", isRoot: true }), true);
});

test("staff web access is limited to journals", () => {
  const staff = { role: "cook", isRoot: false };

  assert.equal(canAccessWebPath(staff, "/journals"), true);
  assert.equal(canAccessWebPath(staff, "/journals/hygiene"), true);
  assert.equal(canAccessWebPath(staff, "/settings"), false);
  assert.equal(canAccessWebPath(staff, "/settings/users"), false);
  // Исключение: страница баллов — сотрудник оставляет там отзыв.
  assert.equal(canAccessWebPath(staff, "/settings/balance"), true);
  // Личный ключ ИИ-ассистента — со своими правами (2026-12-15).
  assert.equal(canAccessWebPath(staff, "/settings/api"), true);
  assert.equal(canAccessWebPath(staff, "/settings/apikeys"), false);
  assert.equal(canAccessWebPath(staff, "/dashboard"), false);
  assert.equal(canAccessWebPath(staff, "/reports"), false);
  assert.equal(getWebHomeHref(staff), "/journals");
});

test("bot CTA copy and mini app root follow the same home rule", () => {
  const staff = { role: "waiter", isRoot: false };
  const manager = { role: "manager", isRoot: false };

  assert.equal(getBotMiniAppLabel(staff), "Открыть журналы");
  assert.equal(getWebHomeHref(staff), "/journals");

  assert.equal(getBotMiniAppLabel(manager), "Открыть кабинет");
  assert.equal(getWebHomeHref(manager), "/home");
});

test("isWorkspaceManager и canAdministerOrganization — одна матрица для всех каналов (2026-12-18)", async () => {
  const { isWorkspaceManager, canAdministerOrganization } = await import("./role-access");
  // Партнёр «на просмотр» и `canManageWorkspace` — этап 3 (AC17); здесь только «Администратор».
  const cases: Array<[string, Record<string, unknown>, boolean | null, boolean]> = [
    ["ROOT", { role: "cook", isRoot: true }, true, true],
    ["ROOT с наблюдателем", { role: "manager", isRoot: true, permissionPreset: "observer" }, true, true],
    ["управляющий", { role: "manager" }, true, true],
    ["владелец (старое имя)", { role: "owner" }, true, true],
    ["заведующий", { role: "head_chef" }, true, false],
    ["технолог (старое имя)", { role: "technologist" }, true, false],
    ["повар", { role: "cook" }, false, false],
    ["управляющий + наблюдатель", { role: "manager", permissionPreset: "observer" }, false, false],
    ["управляющий + контроль-группа", { role: "manager", permissionPreset: "control_group" }, false, false],
    ["повар + «Администратор» (старые данные)", { role: "cook", permissionPreset: "admin" }, false, true],
    ["партнёр на просмотр", { role: "owner", permissionPreset: "admin", partnerAccess: { level: "view" } }, null, false],
    ["партнёр с правкой", { role: "owner", permissionPreset: "admin", partnerAccess: { level: "edit" } }, null, true],
    [
      "переопределение организации не даёт admin.full",
      { role: "head_chef", orgPresetOverrides: { head_chef: ["admin.full"] } },
      true,
      false,
    ],
  ];
  for (const [label, actor, manages, admin] of cases) {
    if (manages !== null) assert.equal(isWorkspaceManager(actor as never), manages, `${label}: ведёт кабинет`);
    assert.equal(canAdministerOrganization(actor as never), admin, `${label}: Администратор`);
  }
});
