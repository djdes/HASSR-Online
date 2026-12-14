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
