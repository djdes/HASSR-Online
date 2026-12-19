import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apiActorFor,
  decideApiKeyOwner,
  keyOwnerCanManage,
  KEY_DIRECTORY_ORG,
  KEY_OWNER_DISABLED,
  KEY_OWNER_NOT_IN_ORG,
  STAFF_KEYS_OFF,
  type ApiKeyOwnerFacts,
} from "@/lib/public-api/key-owner";
import { decideEffectiveActor } from "@/lib/effective-actor";
import { decideOrgMembership } from "@/lib/org-membership";
import { isWorkspaceManager } from "@/lib/role-access";

test("keyOwnerCanManage: management keys manage, control group and observers do not", () => {
  assert.equal(keyOwnerCanManage({ role: "manager" }), true);
  assert.equal(keyOwnerCanManage({ role: "owner", permissionPreset: null }), true);
  assert.equal(keyOwnerCanManage({ role: "manager", permissionPreset: "control_group" }), false);
  // «Наблюдатель» читает в сессии как "owner", но ничего не меняет — и по ключу тоже.
  assert.equal(keyOwnerCanManage({ role: "owner", permissionPreset: "observer" }), false);
  assert.equal(keyOwnerCanManage({ role: "manager", permissionPreset: "observer" }), false);
  assert.equal(keyOwnerCanManage({ role: "cook" }), false);
});

test("keyOwnerCanManage = isWorkspaceManager без ROOT (одно правило со всеми каналами)", () => {
  for (const role of ["owner", "manager", "head_chef", "technologist", "cook", "waiter", null]) {
    for (const permissionPreset of [null, "admin", "head_chef", "cook", "observer", "control_group"]) {
      assert.equal(
        keyOwnerCanManage({ role, permissionPreset }),
        isWorkspaceManager({ role, isRoot: false, permissionPreset }),
        `${role}/${permissionPreset}`
      );
    }
  }
});

const HOME = "org-home";
const NET = "org-net";

function facts(patch: {
  role?: string;
  permissionPreset?: string | null;
  isActive?: boolean;
  archivedAt?: Date | null;
  keyOrg?: string;
  kind?: string | null;
  staffAiKeys?: boolean;
  hasMemberRow?: boolean;
  presetCapabilitiesJson?: unknown;
} = {}): ApiKeyOwnerFacts {
  return {
    user: {
      id: "u1",
      organizationId: HOME,
      role: patch.role ?? "manager",
      permissionPreset: patch.permissionPreset ?? null,
      isActive: patch.isActive ?? true,
      archivedAt: patch.archivedAt ?? null,
    },
    organization: {
      id: patch.keyOrg ?? HOME,
      kind: patch.kind === undefined ? "regular" : patch.kind,
      staffAiKeys: patch.staffAiKeys ?? true,
      presetCapabilitiesJson: patch.presetCapabilitiesJson,
    },
    hasMemberRow: patch.hasMemberRow ?? false,
  };
}

function refusal(decision: ReturnType<typeof decideApiKeyOwner>) {
  return decision.ok ? null : { status: decision.status, reason: decision.reason, error: decision.error };
}

test("дома: руководитель ведёт кабинет, роль и «Роль» — свои", () => {
  const res = decideApiKeyOwner(facts());
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.canManage, true);
  assert.equal(res.actor.via, "home");
  assert.equal(res.actor.role, "manager");
  assert.equal(res.actor.homeRole, "manager");
  assert.equal(res.actor.permissionPreset, null);
  assert.equal(res.actor.isRoot, false);
  assert.equal(res.actor.readOnly, false);
  assert.equal(res.actor.admin, true);
});

test("дома: повар — ключ сотрудника, пока ключи сотрудников не выключены", () => {
  const on = decideApiKeyOwner(facts({ role: "cook" }));
  assert.equal(on.ok && on.canManage, false);
  assert.equal(on.ok && on.actor.role, "cook");
  assert.deepEqual(refusal(decideApiKeyOwner(facts({ role: "cook", staffAiKeys: false }))), {
    status: 403,
    reason: "staff_keys_off",
    error: STAFF_KEYS_OFF,
  });
  // Руководителю выключатель ключей сотрудников не мешает.
  assert.equal(decideApiKeyOwner(facts({ staffAiKeys: false })).ok, true);
});

test("дома: наблюдатель и контроль-группа только смотрят — даже со старой ролью руководителя", () => {
  for (const permissionPreset of ["observer", "control_group"]) {
    for (const role of ["cook", "manager"]) {
      const res = decideApiKeyOwner(facts({ role, permissionPreset }));
      assert.equal(res.ok, true, `${role}/${permissionPreset}`);
      if (!res.ok) continue;
      assert.equal(res.canManage, false);
      assert.equal(res.actor.readOnly, true);
      assert.equal(res.actor.managesWorkspace, false);
      assert.equal(res.actor.admin, false);
      assert.equal(res.actor.permissionPreset, permissionPreset);
      assert.equal(refusal(decideApiKeyOwner(facts({ role, permissionPreset, staffAiKeys: false })))?.reason, "staff_keys_off");
    }
  }
});

test("уволен или в архиве — 403, как раньше", () => {
  assert.deepEqual(refusal(decideApiKeyOwner(facts({ isActive: false }))), {
    status: 403,
    reason: "disabled",
    error: KEY_OWNER_DISABLED,
  });
  assert.equal(refusal(decideApiKeyOwner(facts({ archivedAt: new Date("2026-12-01T00:00:00Z") })))?.reason, "disabled");
  // Уволенный — отказ раньше членства.
  assert.equal(refusal(decideApiKeyOwner(facts({ isActive: false, keyOrg: NET })))?.reason, "disabled");
});

test("рабочая организация сети: руководство дома — роль owner, «Роль» — домашняя", () => {
  const manager = decideApiKeyOwner(facts({ keyOrg: NET, hasMemberRow: true }));
  assert.equal(manager.ok, true);
  if (!manager.ok) return;
  assert.equal(manager.actor.via, "member");
  assert.equal(manager.actor.organizationId, NET);
  assert.equal(manager.actor.role, "owner");
  assert.equal(manager.actor.homeRole, "manager");
  assert.equal(manager.actor.permissionPreset, "admin");
  assert.equal(manager.canManage, true);
  assert.equal(manager.actor.admin, true);

  // Заведующий дома с «Ролью» по должности — заведующий и в сети, не «Администратор».
  const chef = decideApiKeyOwner(facts({ role: "head_chef", keyOrg: NET, hasMemberRow: true }));
  assert.equal(chef.ok, true);
  if (!chef.ok) return;
  assert.equal(chef.actor.role, "owner");
  assert.equal(chef.actor.homeRole, "head_chef");
  assert.equal(chef.actor.permissionPreset, "head_chef");
  assert.equal(chef.canManage, true);
  assert.equal(chef.actor.admin, false);

  // Явная домашняя «Роль» идёт с человеком (раньше в сети она обнулялась).
  const explicit = decideApiKeyOwner(facts({ role: "manager", permissionPreset: "head_chef", keyOrg: NET, hasMemberRow: true }));
  assert.equal(explicit.ok && explicit.actor.permissionPreset, "head_chef");
  assert.equal(explicit.ok && explicit.actor.admin, false);
});

test("рабочая организация сети: понижен дома до сотрудника — 403, ключ больше не работает", () => {
  for (const role of ["cook", "waiter", ""]) {
    assert.deepEqual(refusal(decideApiKeyOwner(facts({ role, keyOrg: NET, hasMemberRow: true }))), {
      status: 403,
      reason: "not_member",
      error: KEY_OWNER_NOT_IN_ORG,
    });
  }
  // Ключи сотрудников включены — всё равно нет: членство не в силе.
  assert.equal(refusal(decideApiKeyOwner(facts({ role: "cook", keyOrg: NET, hasMemberRow: true, staffAiKeys: true })))?.reason, "not_member");
});

test("рабочая организация сети: участие удалено — 403", () => {
  assert.deepEqual(refusal(decideApiKeyOwner(facts({ keyOrg: NET, hasMemberRow: false }))), {
    status: 403,
    reason: "not_member",
    error: KEY_OWNER_NOT_IN_ORG,
  });
});

test("мастер-кабинет справочников — не рабочее место ключа: 403 (как в MAX)", () => {
  for (const role of ["cook", "manager"]) {
    assert.deepEqual(refusal(decideApiKeyOwner(facts({ role, keyOrg: NET, hasMemberRow: true, kind: "directory" }))), {
      status: 403,
      reason: "directory",
      error: KEY_DIRECTORY_ORG,
    });
  }
  // Домашняя организация — мастер-кабинет: тоже нет.
  assert.equal(refusal(decideApiKeyOwner(facts({ kind: "directory" })))?.reason, "directory");
  // Без строки участия — сначала членство.
  assert.equal(refusal(decideApiKeyOwner(facts({ keyOrg: NET, kind: "directory" })))?.reason, "not_member");
});

test("решение ключа = общее правило членства + общий действующий человек", () => {
  const cases = [
    { role: "manager", permissionPreset: null, keyOrg: HOME, hasMemberRow: false },
    { role: "head_chef", permissionPreset: null, keyOrg: NET, hasMemberRow: true },
    { role: "technologist", permissionPreset: "observer", keyOrg: NET, hasMemberRow: true },
    { role: "cook", permissionPreset: "control_group", keyOrg: HOME, hasMemberRow: false },
    { role: "cook", permissionPreset: null, keyOrg: NET, hasMemberRow: true },
  ];
  for (const c of cases) {
    const res = decideApiKeyOwner(facts(c));
    const membership = decideOrgMembership({
      homeOrganizationId: HOME,
      organizationId: c.keyOrg,
      homeRole: c.role,
      membership: c.hasMemberRow ? { organizationKind: "regular" } : null,
    });
    assert.equal(res.ok, membership.ok, JSON.stringify(c));
    if (!res.ok || !membership.ok) continue;
    const expected = decideEffectiveActor({
      user: { id: "u1", organizationId: HOME, role: c.role, isRoot: false, permissionPreset: c.permissionPreset },
      organizationId: c.keyOrg,
      membership,
    });
    assert.deepEqual(res.actor, expected, JSON.stringify(c));
    assert.equal(res.canManage, expected.managesWorkspace);
  }
});

test("переопределения «Ролей» организации доходят до ключа, но «Администратора» не раздают", () => {
  const res = decideApiKeyOwner(facts({ role: "head_chef", presetCapabilitiesJson: { head_chef: ["admin.full"] } }));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.actor.orgPresetOverrides, { head_chef: ["admin.full"] });
  assert.equal(res.actor.admin, false);
  assert.equal(res.canManage, true);
});

test("apiActorFor: ctx.actor несёт «Роль», домашнюю роль и решения; ROOT — никогда", () => {
  const res = decideApiKeyOwner(facts({ role: "head_chef", keyOrg: NET, hasMemberRow: true }));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(apiActorFor(res.actor, "Анна"), {
    id: "u1",
    role: "owner",
    isRoot: false,
    name: "Анна",
    permissionPreset: "head_chef",
    homeRole: "head_chef",
    readOnly: false,
    managesWorkspace: true,
    admin: false,
  });
  const observer = decideApiKeyOwner(facts({ role: "cook", permissionPreset: "observer" }));
  assert.equal(observer.ok && apiActorFor(observer.actor, null).readOnly, true);
  assert.equal(observer.ok && apiActorFor(observer.actor, null).managesWorkspace, false);
});
