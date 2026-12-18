import { test } from "node:test";
import assert from "node:assert/strict";

import { accountOwnerRoleFix } from "@/lib/account-owner-role";

test("новый владелец аккаунта становится «Администратором»", () => {
  assert.equal(accountOwnerRoleFix({ role: "manager", permissionPreset: null }), null);
  assert.equal(accountOwnerRoleFix({ role: "owner", permissionPreset: "admin" }), null);
  assert.deepEqual(accountOwnerRoleFix({ role: "cook", permissionPreset: null }), { role: "manager" });
  assert.deepEqual(accountOwnerRoleFix({ role: "head_chef", permissionPreset: null }), { role: "manager" });
  assert.deepEqual(accountOwnerRoleFix({ role: "head_chef", permissionPreset: "head_chef" }), {
    role: "manager",
    permissionPreset: null,
  });
  assert.deepEqual(accountOwnerRoleFix({ role: "manager", permissionPreset: "observer" }), { permissionPreset: null });
  assert.deepEqual(accountOwnerRoleFix({ role: "cook", permissionPreset: "admin" }), { role: "manager" });
});
