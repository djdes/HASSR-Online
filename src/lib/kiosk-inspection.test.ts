import assert from "node:assert/strict";
import test from "node:test";

import { canOpenInspectionFromKiosk } from "@/lib/kiosk-inspection";

test("проверку с планшета открывает руководство и заведующая с правом менять настройки", () => {
  assert.equal(canOpenInspectionFromKiosk({ role: "manager" }), true);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook", isRoot: true }), true);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook", canManageSettings: true }), true);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook" }), false);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook", canManageSettings: false }), false);
});

test("«только смотрит» не открывает проверку с планшета, даже с руководящей ролью в базе (AC14)", () => {
  assert.equal(canOpenInspectionFromKiosk({ role: "owner", permissionPreset: "observer" }), false);
  assert.equal(canOpenInspectionFromKiosk({ role: "manager", permissionPreset: "control_group" }), false);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook", canManageSettings: true, permissionPreset: "observer" }), false);
  assert.equal(canOpenInspectionFromKiosk({ role: "manager", permissionPreset: "admin" }), true);
  assert.equal(canOpenInspectionFromKiosk({ role: "cook", isRoot: true, permissionPreset: "observer" }), true);
});
