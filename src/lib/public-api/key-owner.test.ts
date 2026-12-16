import { test } from "node:test";
import assert from "node:assert/strict";
import { keyOwnerCanManage } from "@/lib/public-api/key-owner";

test("keyOwnerCanManage: management keys manage, control group and observers do not", () => {
  assert.equal(keyOwnerCanManage({ role: "manager" }), true);
  assert.equal(keyOwnerCanManage({ role: "owner", permissionPreset: null }), true);
  assert.equal(keyOwnerCanManage({ role: "manager", permissionPreset: "control_group" }), false);
  // «Наблюдатель» читает в сессии как "owner", но ничего не меняет — и по ключу тоже.
  assert.equal(keyOwnerCanManage({ role: "owner", permissionPreset: "observer" }), false);
  assert.equal(keyOwnerCanManage({ role: "manager", permissionPreset: "observer" }), false);
  assert.equal(keyOwnerCanManage({ role: "cook" }), false);
});
