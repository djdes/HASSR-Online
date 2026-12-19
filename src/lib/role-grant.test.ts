import { test } from "node:test";
import assert from "node:assert/strict";
import { canGrantManagerRole, clampGrantedRole } from "@/lib/role-grant";

test("canGrantManagerRole: ROOT and manager-level roles may give «manager»", () => {
  assert.equal(canGrantManagerRole({ role: "manager" }), true);
  assert.equal(canGrantManagerRole({ role: "owner" }), true);
  assert.equal(canGrantManagerRole({ role: "cook", isRoot: true }), true);
});

test("canGrantManagerRole: head chef and line staff may not give «manager»", () => {
  assert.equal(canGrantManagerRole({ role: "head_chef" }), false);
  assert.equal(canGrantManagerRole({ role: "technologist" }), false);
  assert.equal(canGrantManagerRole({ role: "cook" }), false);
  assert.equal(canGrantManagerRole({ role: null }), false);
  assert.equal(canGrantManagerRole({}), false);
});

test("canGrantManagerRole = «Администратор» (этап 3): по «Роли», а не по роли сессии", () => {
  // Участник сети: роль сессии owner, домашняя «Роль» — заведующий.
  assert.equal(canGrantManagerRole({ role: "owner", permissionPreset: "head_chef" }), false);
  assert.equal(canGrantManagerRole({ role: "owner", permissionPreset: "admin", partnerAccess: { level: "edit" } }), true);
  assert.equal(canGrantManagerRole({ role: "owner", permissionPreset: "admin", partnerAccess: { level: "view" } }), false);
  assert.equal(canGrantManagerRole({ role: "owner", permissionPreset: "observer" }), false);
  assert.equal(canGrantManagerRole({ role: "manager", permissionPreset: "control_group" }), false);
  // Без «Роли» — по роли, как раньше.
  assert.equal(canGrantManagerRole({ role: "owner" }), true);
  assert.equal(canGrantManagerRole({ role: "owner", isRoot: true, permissionPreset: "observer" }), true);
});

test("clampGrantedRole: a head chef's «manager» becomes «head_chef»", () => {
  assert.equal(clampGrantedRole({ role: "head_chef" }, "manager"), "head_chef");
  assert.equal(clampGrantedRole({ role: "owner", permissionPreset: "head_chef" }, "manager"), "head_chef");
});

test("clampGrantedRole: other roles and manager-level actors keep the role", () => {
  assert.equal(clampGrantedRole({ role: "head_chef" }, "cook"), "cook");
  assert.equal(clampGrantedRole({ role: "head_chef" }, "head_chef"), "head_chef");
  assert.equal(clampGrantedRole({ role: "manager" }, "manager"), "manager");
  assert.equal(clampGrantedRole({ role: "owner" }, "manager"), "manager");
  assert.equal(clampGrantedRole({ role: "cook", isRoot: true }, "manager"), "manager");
});

// ── AC7: the routes that give a role use these helpers ─────────────────
import { readFileSync } from "node:fs";
import path from "node:path";

function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

test("invite routes answer 403 to «manager» from someone who cannot give it", () => {
  for (const rel of ["src/app/api/users/invite/route.ts", "src/app/api/users/invite/tg/route.ts"]) {
    const src = source(rel);
    assert.match(
      src,
      /data\.role === "manager" && !canGrantManagerRole\(session\.user\)[\s\S]{0,200}status: 403/,
      rel,
    );
  }
});

test("PUT /api/users/[id]: «manager» only from a manager-level actor; the retired settings flag is never written", () => {
  const src = source("src/app/api/users/[id]/route.ts");
  assert.match(src, /const mayGrantManager = canGrantManagerRole\(session\.user\)/);
  assert.match(
    src,
    /nextRole === "manager" && normalizeUserRole\(user\.role\) !== "manager" && !mayGrantManager[\s\S]{0,300}status: 403/,
  );
  // 2026-12-18: «Разрешение менять настройки» заменила роль «Администратор».
  assert.doesNotMatch(src, /canManageSettings\s*(:\s*(true|canManageSettings)\b|\?)|\.\.\.\(canManageSettings/);
  // A «Руководство» position chosen by a head chef gives the head chef role.
  assert.match(src, /clampGrantedRole\(session\.user, toCanonicalUserRole\(roleForPositionCategory\(/);
});

test("staff creation from a «Руководство» position clamps the role to the creator's", () => {
  const create = source("src/lib/staff-create.ts");
  assert.match(create, /grantedBy\?: ManagerGrantActor;/);
  assert.match(create, /role: input\.grantedBy\s*\?\s*clampGrantedRole\(input\.grantedBy, deriveRoleFromCategory\(position\.categoryKey\)\)/);
  const api = source("src/app/api/staff/route.ts");
  assert.match(api, /grantedBy: session\.user/);
  // The retired settings flag is no longer passed to staff creation.
  assert.doesNotMatch(api, /canGrantManagerRole\(session\.user\) \? \{ canManageSettings \}/);
  assert.doesNotMatch(create, /canManageSettings/);
  for (const rel of ["src/app/api/staff/bulk/route.ts", "src/app/api/staff/import/route.ts"]) {
    assert.match(source(rel), /clampGrantedRole\(session\.user, /, rel);
  }
  assert.match(source("src/app/api/staff/timesheet/apply/route.ts"), /grantedBy: session\.user/);
  const actions = source("src/lib/ai-assistant/actions.ts");
  assert.match(actions, /grantedBy:\s*ctx\.actor/);
  // По ключу API ранг — по домашней роли и «Роли» (этап 3).
  assert.match(actions, /role: ctx\.actor\.homeRole, isRoot: ctx\.actor\.isRoot, permissionPreset: ctx\.actor\.permissionPreset \?\? null/);
});
