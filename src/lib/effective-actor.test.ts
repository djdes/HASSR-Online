import assert from "node:assert/strict";
import test from "node:test";

import { decideEffectiveActor, memberPresetFor, parsePresetOverrides } from "./effective-actor";
import { decideOrgMembership } from "./org-membership";
import { decideJournalAcl } from "./journal-acl";

const home = { ok: true as const, via: "home" as const, role: null, directory: false as const };
const member = { ok: true as const, via: "member" as const, role: "owner" as const, directory: false };
const directory = { ...member, directory: true };

function actor(user: { role: string; permissionPreset?: string | null; isRoot?: boolean }, membership = home as typeof home | typeof member) {
  return decideEffectiveActor({
    user: { id: "u", organizationId: "home", isRoot: user.isRoot ?? false, permissionPreset: user.permissionPreset ?? null, role: user.role },
    organizationId: membership.via === "home" ? "home" : "net",
    membership,
  });
}

test("дома: администратор, заведующий, повар", () => {
  const manager = actor({ role: "manager" });
  assert.equal(manager.admin, true);
  assert.equal(manager.managesWorkspace, true);
  const chef = actor({ role: "head_chef" });
  assert.equal(chef.admin, false);
  assert.equal(chef.managesWorkspace, true);
  const cook = actor({ role: "cook" });
  assert.equal(cook.admin, false);
  assert.equal(cook.managesWorkspace, false);
  assert.equal(cook.readOnly, false);
});

test("наблюдатель и контроль-группа только смотрят — даже со старой ролью руководителя", () => {
  for (const permissionPreset of ["observer", "control_group"]) {
    const a = actor({ role: "manager", permissionPreset });
    assert.equal(a.readOnly, true);
    assert.equal(a.managesWorkspace, false);
    assert.equal(a.admin, false);
  }
  assert.equal(actor({ role: "cook", permissionPreset: "control_group" }).controlGroup, true);
  assert.equal(actor({ role: "owner", permissionPreset: "observer" }).observer, true);
});

test("рабочая организация сети: роль owner, «Роль» — домашняя", () => {
  const manager = actor({ role: "manager" }, member);
  assert.equal(manager.role, "owner");
  assert.equal(manager.homeRole, "manager");
  assert.equal(manager.permissionPreset, "admin");
  assert.equal(manager.admin, true);
  // Заведующий дома не становится «Администратором» в сети.
  const chef = actor({ role: "head_chef" }, member);
  assert.equal(chef.permissionPreset, "head_chef");
  assert.equal(chef.admin, false);
  assert.equal(chef.managesWorkspace, true);
  // Явная «Роль» идёт с человеком.
  assert.equal(actor({ role: "manager", permissionPreset: "head_chef" }, member).permissionPreset, "head_chef");
});

test("мастер-кабинет: «Роль» как раньше", () => {
  const cook = actor({ role: "cook" }, directory);
  assert.equal(cook.role, "owner");
  assert.equal(cook.permissionPreset, null);
  const observer = actor({ role: "cook", permissionPreset: "observer" }, directory);
  assert.equal(observer.readOnly, true);
});

test("ROOT — администратор всегда", () => {
  const root = actor({ role: "manager", permissionPreset: "observer", isRoot: true });
  assert.equal(root.admin, true);
  assert.equal(root.managesWorkspace, true);
  assert.equal(root.readOnly, false);
});

test("переопределения организации не дают admin.full", () => {
  const a = decideEffectiveActor({
    user: { id: "u", organizationId: "home", isRoot: false, permissionPreset: "cook", role: "cook" },
    organizationId: "home",
    membership: home,
    presetCapabilitiesJson: { cook: ["admin.full", "staff.view"] },
  });
  assert.equal(a.admin, false);
  assert.deepEqual(a.orgPresetOverrides, { cook: ["admin.full", "staff.view"] });
});

test("memberPresetFor и parsePresetOverrides", () => {
  assert.equal(memberPresetFor({ permissionPreset: null, homeRole: "owner" }), "admin");
  assert.equal(memberPresetFor({ permissionPreset: null, homeRole: "technologist" }), "head_chef");
  assert.equal(memberPresetFor({ permissionPreset: "observer", homeRole: "manager" }), "observer");
  assert.equal(memberPresetFor({ permissionPreset: "bogus", homeRole: "manager" }), "admin");
  assert.equal(parsePresetOverrides(null), null);
  assert.equal(parsePresetOverrides(["x"]), null);
  assert.equal(parsePresetOverrides("x"), null);
  assert.deepEqual(parsePresetOverrides({ cook: [] }), { cook: [] });
});

test("журналы: контроль-группа только читает", () => {
  const cg = actor({ role: "cook", permissionPreset: "control_group" });
  assert.equal(decideJournalAcl(cg, "write", null), false);
});

test("правило членства и действующий человек вместе", () => {
  const decision = decideOrgMembership({
    homeOrganizationId: "home",
    organizationId: "net",
    homeRole: "head_chef",
    membership: { organizationKind: "regular" },
  });
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  const a = decideEffectiveActor({
    user: { id: "u", organizationId: "home", isRoot: false, permissionPreset: null, role: "head_chef" },
    organizationId: "net",
    membership: decision,
  });
  assert.equal(a.via, "member");
  assert.equal(a.admin, false);
});

test("мастер-кабинет — не рабочее место для мессенджеров и ключей", async () => {
  const { channelWorkspaceRefusal } = await import("./effective-actor");
  assert.equal(channelWorkspaceRefusal("directory"), "directory");
  assert.equal(channelWorkspaceRefusal("regular"), null);
  assert.equal(channelWorkspaceRefusal(null), null);
});
