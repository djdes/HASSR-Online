import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { staffAccessPermissions, staffSignInFields } from "@/lib/staff-access-view";
import type { StaffTargetFacts } from "@/lib/staff-target-guard";

/**
 * Окно «Настройка доступа» (этап 3, AC17, P3-R21): логин, почта входа и
 * Telegram — только с правом «вход» по человеку; «Роль» — только
 * «Администратору» и только тому, кого ему можно уволить.
 */

const admin = { id: "a1", role: "owner", isRoot: false };
const headChef = { id: "h1", role: "head_chef", isRoot: false };
const viewPartner = { id: "p1", role: "owner", isRoot: false, partnerAccess: { level: "view" } };
const editPartner = { id: "p2", role: "owner", isRoot: false, partnerAccess: { level: "edit" } };
const observer = { id: "ob1", role: "owner", isRoot: false, permissionPreset: "observer" };

const fact = (over: Partial<StaffTargetFacts> & { id: string }): StaffTargetFacts => ({
  role: "cook",
  isRoot: false,
  canManageSettings: false,
  isAccountOwner: false,
  ...over,
});
const cook = fact({ id: "c1" });
const manager = fact({ id: "m1", role: "manager" });
const accountOwner = fact({ id: "o1", role: "manager", isAccountOwner: true });
const root = fact({ id: "r1", role: "owner", isRoot: true });

const user = { email: "cook@example.com", passwordHash: "hash", telegramChatId: "42" };

test("партнёр «на просмотр» и наблюдатель: ни входа, ни Telegram, ни «Роли»", () => {
  for (const actor of [viewPartner, observer]) {
    const view = staffAccessPermissions(actor, cook);
    assert.deepEqual(view.allowed, { edit: false, access: false, deactivate: false });
    assert.equal(view.canChangePreset, false);
    assert.deepEqual(staffSignInFields(view.allowed, user), {
      email: null,
      login: null,
      hasBrowserAccess: null,
      hasTelegramAccess: null,
    });
  }
});

test("администратор и владелец аккаунта: правка есть, логина и «Роли» — нет", () => {
  const view = staffAccessPermissions(admin, accountOwner);
  assert.deepEqual(view.allowed, { edit: true, access: false, deactivate: false });
  assert.equal(view.canChangePreset, false);
  assert.equal(staffSignInFields(view.allowed, user).login, null);
});

test("администратор и повар: всё, включая «Роль» и логин", () => {
  const view = staffAccessPermissions(admin, cook);
  assert.deepEqual(view.allowed, { edit: true, access: true, deactivate: true });
  assert.equal(view.canChangePreset, true);
  assert.deepEqual(staffSignInFields(view.allowed, user), {
    email: "cook@example.com",
    login: "cook@example.com",
    hasBrowserAccess: true,
    hasTelegramAccess: true,
  });
  // Без пароля логина нет: входа в браузер у человека нет.
  assert.equal(staffSignInFields(view.allowed, { ...user, passwordHash: null }).login, null);
});

test("заведующий: повара ведёт, но «Роль» не меняет; руководителя не трогает", () => {
  const cookView = staffAccessPermissions(headChef, cook);
  assert.deepEqual(cookView.allowed, { edit: true, access: true, deactivate: true });
  assert.equal(cookView.canChangePreset, false);
  const managerView = staffAccessPermissions(headChef, manager);
  assert.deepEqual(managerView.allowed, { edit: false, access: false, deactivate: false });
  assert.equal(managerView.canChangePreset, false);
  assert.equal(staffSignInFields(managerView.allowed, user).login, null);
});

test("ROOT-цель и неизвестный человек — без прав; партнёр с правкой — как платформа", () => {
  assert.equal(staffAccessPermissions(admin, root).canChangePreset, false);
  assert.deepEqual(staffAccessPermissions(admin, null), {
    allowed: { edit: false, access: false, deactivate: false },
    canChangePreset: false,
  });
  const partner = staffAccessPermissions(editPartner, accountOwner);
  assert.deepEqual(partner.allowed, { edit: true, access: true, deactivate: true });
  assert.equal(partner.canChangePreset, true);
});

test("маршрут и страница доступа: права из одного правила, PUT — с проверкой цели", () => {
  const route = readFileSync("src/app/api/users/[id]/access/route.ts", "utf8");
  assert.match(route, /const \{ allowed, canChangePreset \} = staffAccessPermissions\(/);
  assert.match(route, /const signIn = staffSignInFields\(allowed, user\);/);
  const put = route.slice(route.indexOf("export async function PUT"));
  assert.match(put, /if \(!canManageWorkspace\(session\.user\)\) \{/);
  assert.match(put, /await staffTargetRefusal\(session, id, "access"\);/);
  const page = readFileSync("src/app/(dashboard)/settings/users/[id]/access/page.tsx", "utf8");
  assert.match(page, /if \(!targetFacts \|\| !staffTargetPermissions\(session\.user, targetFacts\)\.access\) \{\n\s*forbidden\(\);/);
});
