import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { MiniNavActor } from "@/app/mini/_lib/nav-items";
import { resolveMiniRole } from "@/lib/mini-role";
import { hasCapability } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess, isStaffRestrictedWebPath } from "@/lib/role-access";
import { isManagementRole } from "@/lib/user-roles";

/**
 * Режим мини-приложения — только по «Роли» сессии (решение 5 владельца,
 * 2026-12-18). Роли сессии: руководитель — `owner`, заведующая —
 * `technologist`, повар — `operator` (`getPermissionRole`); наблюдатель в
 * сессии — `owner` (observerSections).
 */

test("resolveMiniRole returns readonly fallback for null actor", () => {
  const resolved = resolveMiniRole(null);
  assert.equal(resolved.kind, "readonly");
  assert.equal(resolved.group, "staff");
  assert.equal(resolved.mode, "readonly");
  assert.equal(resolved.homeHref, "/mini/today");
  assert.deepEqual(
    resolved.quickActions.map((a) => a.href),
    ["/mini/today", "/mini/me"]
  );
});

test("resolveMiniRole resolves manager and owner to manager dashboard with full quick actions", () => {
  for (const role of ["manager", "owner"] as const) {
    const resolved = resolveMiniRole({ role });
    assert.equal(resolved.kind, "manager");
    assert.equal(resolved.group, "manager");
    assert.equal(resolved.mode, "manager");
    assert.equal(resolved.homeHref, "/dashboard");
    assert.deepEqual(
      resolved.quickActions.map((a) => a.href),
      ["/journals", "/verifications", "/settings/users", "/reports"]
    );
  }
});

test("resolveMiniRole resolves head_chef to supervisor on /control-board with the manager summary", () => {
  for (const role of ["head_chef", "technologist"] as const) {
    const resolved = resolveMiniRole({ role });
    assert.equal(resolved.kind, "supervisor");
    assert.equal(resolved.group, "manager");
    assert.equal(resolved.mode, "manager");
    assert.equal(resolved.homeHref, "/control-board");
    assert.deepEqual(
      resolved.quickActions.map((a) => a.href),
      ["/control-board", "/verifications", "/team"]
    );
  }
});

test("resolveMiniRole: control_group verifies (supervisor tiles) but only views (mode readonly)", () => {
  const controlGroup = resolveMiniRole({ role: "operator", permissionPreset: "control_group" });
  assert.equal(controlGroup.kind, "supervisor");
  assert.equal(controlGroup.group, "manager");
  assert.equal(controlGroup.mode, "readonly");
  assert.equal(controlGroup.homeHref, "/journals");
  assert.deepEqual(
    controlGroup.quickActions.map((a) => a.href),
    ["/control-board", "/verifications"]
  );

  // Старая роль руководителя в базе не делает контроль-группу руководством.
  const legacyManager = resolveMiniRole({ role: "owner", permissionPreset: "control_group" });
  assert.equal(legacyManager.kind, "supervisor");
  assert.equal(legacyManager.mode, "readonly");
  assert.deepEqual(
    legacyManager.quickActions.map((a) => a.href),
    ["/control-board", "/verifications"]
  );
});

test("resolveMiniRole: observer only views — no manager mode and no /reports or /settings/users tiles", () => {
  const observer = resolveMiniRole({ role: "owner", permissionPreset: "observer" });
  assert.equal(observer.kind, "readonly");
  assert.equal(observer.group, "staff");
  assert.equal(observer.mode, "readonly");
  const hrefs = observer.quickActions.map((a) => a.href);
  assert.deepEqual(hrefs, ["/journals", "/mini/me"]);
  for (const href of ["/reports", "/settings/users", "/verifications"]) {
    assert.equal(hrefs.includes(href), false, href);
  }
});

test("resolveMiniRole: ROOT is never read-only", () => {
  const root = resolveMiniRole({ role: "operator", isRoot: true, permissionPreset: "control_group" });
  assert.equal(root.kind, "manager");
  assert.equal(root.mode, "manager");
});

test("resolveMiniRole resolves cook and waiter to staff without manager routes", () => {
  const managerOnlyRoutes = new Set([
    "/verifications",
    "/settings/users",
    "/reports",
    "/control-board",
  ]);

  for (const role of ["cook", "waiter", "operator"] as const) {
    const resolved = resolveMiniRole({ role });
    assert.equal(resolved.kind, "staff");
    assert.equal(resolved.group, "staff");
    assert.equal(resolved.mode, "staff");
    assert.equal(resolved.homeHref, "/mini/today");
    assert.deepEqual(
      resolved.quickActions.map((a) => a.href),
      ["/mini/today", "/mini/me"]
    );
    for (const action of resolved.quickActions) {
      assert.equal(managerOnlyRoutes.has(action.href), false);
    }
  }
});

test("resolveMiniRole: «Роль» «Администратор» в сессии (роль owner) — руководство; при роли повара в базе — нет", () => {
  // Сессия: «Роль» «Администратор» пишет роль руководителя → роль сессии owner.
  const session = resolveMiniRole({ role: "owner", permissionPreset: "admin" });
  assert.equal(session.kind, "manager");
  assert.equal(session.mode, "manager");

  // Устаревшая строка: пресет «Администратор» при роли повара. Руководством
  // кабинета это не делает — плитки только те, что откроются.
  const stale = resolveMiniRole({ role: "operator", permissionPreset: "admin" });
  assert.notEqual(stale.mode, "manager");
  assert.equal(stale.quickActions.some((a) => a.href === "/reports" || a.href === "/settings/users"), false);
});

test("resolveMiniRole: journals are shown by «Роль», not by «Права доступа»", () => {
  const withJournals = resolveMiniRole({ role: "operator", orgPresetOverrides: { cook: ["journals.view"] } });
  assert.equal(withJournals.kind, "staff");
  assert.equal(withJournals.mode, "staff");
  assert.deepEqual(
    withJournals.quickActions.map((a) => a.href),
    ["/mini/today", "/journals", "/mini/me"]
  );
});

/**
 * Пускает ли proxy и сама страница (`src/proxy.ts`, страницы кабинета):
 * плитка, после которой человека перекидывает обратно, выглядит как
 * перезагрузка приложения.
 */
function serverAllows(actor: MiniNavActor, href: string): boolean {
  if (href === "/mini" || href.startsWith("/mini/")) return true;
  if (isStaffRestrictedWebPath(href) && !hasFullWorkspaceAccess(actor)) return false;
  switch (href) {
    case "/journals":
      return hasCapability(actor, "journals.view");
    case "/verifications":
      return hasCapability(actor, "tasks.verify");
    case "/control-board":
      return hasCapability(actor, "tasks.verify") || hasCapability(actor, "admin.full");
    case "/team":
      return (
        hasCapability(actor, "staff.view") ||
        hasCapability(actor, "tasks.verify") ||
        hasCapability(actor, "admin.full")
      );
    case "/reports":
      return hasFullWorkspaceAccess(actor);
    case "/settings/users":
      return actor.isRoot === true || isManagementRole(actor.role);
    case "/dashboard":
      return hasCapability(actor, "journals.view") && hasFullWorkspaceAccess(actor);
    default:
      return false;
  }
}

test("resolveMiniRole offers only tiles and a home the server opens (no bounce)", () => {
  const actors: Array<[string, MiniNavActor]> = [
    ["owner", { role: "owner" }],
    ["manager", { role: "manager" }],
    ["head_chef", { role: "head_chef" }],
    ["technologist session", { role: "technologist" }],
    ["cook", { role: "cook" }],
    ["operator session", { role: "operator" }],
    ["waiter", { role: "waiter" }],
    ["observer session", { role: "owner", permissionPreset: "observer" }],
    ["observer raw", { role: "operator", permissionPreset: "observer" }],
    ["control_group", { role: "operator", permissionPreset: "control_group" }],
    ["control_group legacy manager", { role: "owner", permissionPreset: "control_group" }],
    ["ROOT", { role: "operator", isRoot: true }],
    ["manager narrowed to cook", { role: "owner", permissionPreset: "cook" }],
    ["stale cook admin", { role: "operator", permissionPreset: "admin" }],
    ["head_chef with journals", { role: "technologist", orgPresetOverrides: { head_chef: ["journals.view", "tasks.verify", "staff.view"] } }],
  ];
  for (const [label, actor] of actors) {
    const resolved = resolveMiniRole(actor);
    for (const action of resolved.quickActions) {
      assert.ok(serverAllows(actor, action.href), `${label}: ${action.href}`);
    }
    assert.ok(serverAllows(actor, resolved.homeHref), `${label}: home ${resolved.homeHref}`);
  }
});

test("Mini App code does not read «Права доступа»", () => {
  for (const file of [
    "src/lib/mini-role.ts",
    "src/app/api/mini/session/route.ts",
    "src/app/api/mini/home/route.ts",
    "src/app/api/mini/link-telegram-phone/route.ts",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /@\/lib\/permissions(-server)?"/, file);
    assert.doesNotMatch(src, /getUserPermissions|isManagerLikePermissions/, file);
  }
  // Режим данных — из resolveMiniRole.
  assert.match(readFileSync("src/app/api/mini/session/route.ts", "utf8"), /mode: resolved\.mode/);
  assert.match(readFileSync("src/app/api/mini/home/route.ts", "utf8"), /resolveMiniRole\(session\.user\)/);
});
