import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decideStaffTargetAction, isManagerLevelTarget, type StaffTargetFacts } from "@/lib/staff-target-guard";

// Session roles: manager → "owner", head chef → "technologist", staff → "operator".
const manager = { id: "m1", role: "owner", isRoot: false, permissionPreset: null };
const headChef = { id: "h1", role: "technologist", isRoot: false, permissionPreset: null };
const root = { id: "r1", role: "owner", isRoot: true, permissionPreset: null };

function target(overrides: Partial<StaffTargetFacts> = {}): StaffTargetFacts {
  return { id: "t1", role: "cook", isRoot: false, canManageSettings: false, isAccountOwner: false, ...overrides };
}

test("manager-level targets: role manager, legacy owner or the settings permission", () => {
  assert.equal(isManagerLevelTarget({ role: "manager", canManageSettings: false }), true);
  assert.equal(isManagerLevelTarget({ role: "owner", canManageSettings: false }), true);
  assert.equal(isManagerLevelTarget({ role: "cook", canManageSettings: true }), true);
  assert.equal(isManagerLevelTarget({ role: "head_chef", canManageSettings: false }), false);
  assert.equal(isManagerLevelTarget({ role: "cook", canManageSettings: false }), false);
});

test("head chef manages staff but not a manager", () => {
  assert.equal(decideStaffTargetAction(headChef, target(), "access"), null);
  assert.equal(decideStaffTargetAction(headChef, target(), "deactivate"), null);
  for (const kind of ["edit", "access", "deactivate"] as const) {
    assert.equal(decideStaffTargetAction(headChef, target({ role: "manager" }), kind), "manager");
    assert.equal(decideStaffTargetAction(headChef, target({ canManageSettings: true }), kind), "manager");
  }
});

test("a manager manages other managers and head chefs", () => {
  assert.equal(decideStaffTargetAction(manager, target({ role: "manager" }), "access"), null);
  assert.equal(decideStaffTargetAction(manager, target({ role: "head_chef" }), "deactivate"), null);
});

test("account owner: only themselves for access and deactivation; others may edit the card", () => {
  const owner = target({ id: "o1", role: "manager", isAccountOwner: true });
  assert.equal(decideStaffTargetAction(manager, owner, "access"), "account_owner");
  assert.equal(decideStaffTargetAction(manager, owner, "deactivate"), "account_owner");
  assert.equal(decideStaffTargetAction(manager, owner, "edit"), null);
  assert.equal(decideStaffTargetAction({ ...manager, id: "o1" }, owner, "access"), null);
  assert.equal(decideStaffTargetAction(headChef, owner, "edit"), "manager");
});

test("ROOT, a platform admin in the cabinet and a partner are not limited", () => {
  const owner = target({ id: "o1", role: "manager", isAccountOwner: true });
  assert.equal(decideStaffTargetAction(root, owner, "deactivate"), null);
  assert.equal(decideStaffTargetAction({ ...manager, actingAsOrganizationId: "org-1" }, owner, "access"), null);
  assert.equal(decideStaffTargetAction({ ...headChef, partnerAccess: { level: "edit" } }, target({ role: "manager" }), "access"), null);
});

test("observer and control group only look — even PIN reading is refused", () => {
  const observer = { ...manager, permissionPreset: "observer" };
  const control = { ...manager, permissionPreset: "control_group" };
  assert.equal(decideStaffTargetAction(observer, target(), "access"), "read_only");
  assert.equal(decideStaffTargetAction(control, target(), "access"), "read_only");
  assert.equal(decideStaffTargetAction(control, target(), "edit"), "read_only");
});

test("ROOT account is never touched by the organization; self is allowed", () => {
  assert.equal(decideStaffTargetAction(manager, target({ isRoot: true }), "edit"), "root");
  assert.equal(decideStaffTargetAction(headChef, target({ id: "h1", role: "head_chef" }), "access"), null);
});

test("one loader of target facts: the staff card on the site and MAX invites", () => {
  const src = readFileSync(path.join(process.cwd(), "src/lib/staff-target-guard.server.ts"), "utf8");
  assert.match(src, /export async function loadStaffTargetFacts\(\s*organizationId: string,\s*targetId: string\s*\): Promise<StaffTargetFacts \| null>/);
  const refusal = src.slice(src.indexOf("export async function staffTargetRefusal"));
  assert.match(refusal, /const facts = await loadStaffTargetFacts\(getActiveOrgId\(session\), targetId\);/);
  assert.match(refusal, /decideStaffTargetAction\(session\.user, facts, kind\)/);
  assert.match(readFileSync(path.join(process.cwd(), "src/lib/max/invite.ts"), "utf8"), /loadStaffTargetFacts\(/);
});
