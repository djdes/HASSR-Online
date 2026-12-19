import assert from "node:assert/strict";
import test from "node:test";

import { decideOrgMembership } from "./org-membership";
import { ALL_PRESETS } from "./permission-presets";
import { roleForPreset } from "./staff-preset-change";
import { isManagementRole } from "./user-roles";

const facts = (over: Partial<Parameters<typeof decideOrgMembership>[0]> = {}) => ({
  homeOrganizationId: "home",
  organizationId: "net",
  homeRole: "manager",
  membership: { organizationKind: "regular" },
  ...over,
});

test("домашняя организация — всегда да, роль как есть", () => {
  for (const homeRole of ["cook", "manager", null]) {
    const decision = decideOrgMembership(facts({ organizationId: "home", homeRole, membership: null }));
    assert.deepEqual(decision, { ok: true, via: "home", role: homeRole, directory: false });
  }
});

test("чужая без строки членства — нет", () => {
  assert.deepEqual(decideOrgMembership(facts({ membership: null })), { ok: false, reason: "not_member" });
});

test("рабочая организация сети — только руководство дома, роль owner", () => {
  for (const homeRole of ["manager", "head_chef", "owner", "technologist"]) {
    assert.deepEqual(decideOrgMembership(facts({ homeRole })), {
      ok: true,
      via: "member",
      role: "owner",
      directory: false,
    });
  }
  for (const homeRole of ["cook", "waiter", "operator", null, ""]) {
    assert.deepEqual(decideOrgMembership(facts({ homeRole })), { ok: false, reason: "demoted" });
  }
  // Вид организации неизвестен — обычная.
  assert.equal(decideOrgMembership(facts({ homeRole: "cook", membership: { organizationKind: null } })).ok, false);
});

test("мастер-кабинет справочников — любому, кому дали доступ", () => {
  assert.deepEqual(decideOrgMembership(facts({ homeRole: "cook", membership: { organizationKind: "directory" } })), {
    ok: true,
    via: "member",
    role: "owner",
    directory: true,
  });
});

test("инвариант: в рабочей организации сети не бывает «только смотрит» (роль по «Роли» не руководство)", () => {
  for (const preset of ALL_PRESETS) {
    if (preset === "admin" || preset === "head_chef") continue;
    for (const currentRole of ["manager", "head_chef", "cook", "waiter"]) {
      const role = roleForPreset(preset, { currentRole, positionCategoryKey: null });
      assert.equal(isManagementRole(role), false, `${preset} × ${currentRole}`);
    }
  }
});
