import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { hasCapability, pickFirstWritable, presetCapabilitiesFor } from "@/lib/permission-presets";

test("«Администратор» — только у роли «Администратор»: настройка организации его не раздаёт", () => {
  const overrides = { head_chef: ["staff.view", "admin.full"], observer: ["journals.view", "admin.full"] };
  assert.equal(hasCapability({ role: "head_chef", orgPresetOverrides: overrides }, "admin.full"), false);
  assert.equal(hasCapability({ role: "manager", permissionPreset: "observer", orgPresetOverrides: overrides }, "admin.full"), false);
  assert.equal(hasCapability({ role: "manager", orgPresetOverrides: overrides }, "admin.full"), true);
  assert.equal(hasCapability({ role: "cook", permissionPreset: "admin" }, "admin.full"), true);
  assert.equal(hasCapability({ role: "cook", isRoot: true }, "admin.full"), true);
  // Остальное из настройки организации работает.
  assert.equal(hasCapability({ role: "head_chef", orgPresetOverrides: overrides }, "staff.view"), true);
  assert.deepEqual(presetCapabilitiesFor("head_chef", overrides), ["staff.view"]);
  assert.deepEqual(presetCapabilitiesFor("observer", overrides), ["journals.view"]);
  assert.ok(presetCapabilitiesFor("admin", overrides).includes("admin.full"));
});

test("матрица «Роли» запирает строку «Администратор» и на сервере не сохраняет её", () => {
  const route = readFileSync("src/app/api/settings/role-presets/route.ts", "utf8");
  assert.match(route, /filter\(\(cap\) => cap !== "admin\.full"\)/);
  const client = readFileSync("src/components/settings/role-presets-client.tsx", "utf8");
  assert.match(client, /capability === "admin\.full"/);
  assert.match(client, /if \(isLocked\(preset, capability\)\) return;/);
});

test("pickFirstWritable: наблюдатель и контроль-группа сами в поле не встают", () => {
  const users = [
    { id: "obs", permissionPreset: "observer" },
    { id: "ctl", permissionPreset: "control_group" },
    { id: "cook", permissionPreset: null },
  ];
  assert.equal(pickFirstWritable(users)?.id, "cook");
  assert.equal(pickFirstWritable(users.slice(0, 2)), undefined);
  // Без пресета в данных — первый, как раньше.
  assert.equal(pickFirstWritable([{ id: "a" }, { id: "b" }])?.id, "a");
});
