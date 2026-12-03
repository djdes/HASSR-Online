import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  COLD_SENSOR_JOURNAL_CODE,
  SENSOR_AUTOFILL_LOCKED_CODE,
  SENSOR_AUTOFILL_NO_DEVICE_CODE,
  canEnableColdSensorAutoFill,
  hasEquipmentConnectedSensor,
  isColdSensorEntryMutationAllowed,
  pickColdSensorSlotIndex,
  pickColdSensorSlotKeys,
  orgLocalHour,
  mergeColdSensorCorrections,
} from "./cold-sensor-autofill";

test("comment from an older page preserves the current sensor reading and metadata", () => {
  const current = { temperatures: { fridge: 9.5 }, source: "sensor", statuses: {}, readingPhotos: { fridge: "/photo" } };
  const incoming = { temperatures: { fridge: 4 }, source: "manual", corrections: { fridge: "Called technician" } };
  assert.deepEqual(mergeColdSensorCorrections(current, incoming), {
    ...current, corrections: incoming.corrections,
  });
});

test("sensor slots use the organization's local hour across UTC midnight", () => {
  const now = new Date("2026-12-03T22:30:00Z");
  assert.equal(orgLocalHour("Europe/Moscow", now), 1);
  assert.equal(pickColdSensorSlotIndex(3, orgLocalHour("Asia/Tashkent", now)), 0);
});

test("hasEquipmentConnectedSensor: распознаёт Tuya ID и внешний температурный датчик, игнорирует УФ-лампы и влажность", () => {
  assert.equal(
    hasEquipmentConnectedSensor({
      id: "eq-1",
      name: "Холодильник №1",
      type: "refrigerator",
      tuyaDeviceId: "bf1234567890",
      sensorMappings: [],
    }),
    true
  );

  assert.equal(
    hasEquipmentConnectedSensor({
      id: "eq-2",
      name: "Морозильная камера ESP32",
      type: "freezer",
      tuyaDeviceId: null,
      sensorMappings: [{ readingType: "temperature" }],
    }),
    true
  );

  assert.equal(
    hasEquipmentConnectedSensor({
      id: "eq-3",
      name: "Гигрометр склада",
      type: "sensor",
      tuyaDeviceId: "   ",
      sensorMappings: [{ readingType: "humidity" }],
    }),
    false
  );

  assert.equal(
    hasEquipmentConnectedSensor({
      id: "eq-4",
      name: "Рециркулятор цеха",
      type: "uv_lamp",
      tuyaDeviceId: "bf1234567890",
      sensorMappings: [{ readingType: "temperature" }],
    }),
    false
  );

  assert.equal(
    hasEquipmentConnectedSensor({
      id: "eq-5",
      name: "Холодильник без датчика",
      type: "refrigerator",
      tuyaDeviceId: null,
      sensorMappings: [],
    }),
    false
  );
});

test("canEnableColdSensorAutoFill: включение требует подключённого датчика, выключение разрешено всегда", () => {
  const blocked = canEnableColdSensorAutoFill({ enabled: true, connectedDeviceCount: 0 });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.code, SENSOR_AUTOFILL_NO_DEVICE_CODE);
    assert.match(blocked.error, /Подключите датчик температуры/);
  }

  assert.deepEqual(canEnableColdSensorAutoFill({ enabled: true, connectedDeviceCount: 1 }), {
    ok: true,
  });
  assert.deepEqual(canEnableColdSensorAutoFill({ enabled: false, connectedDeviceCount: 0 }), {
    ok: true,
  });
});

test("isColdSensorEntryMutationAllowed: блокирует ручное создание и изменение температур/статусов/фото, разрешает только комментарий к отклонению", () => {
  const sensorRow = {
    responsibleTitle: "Шеф-повар",
    temperatures: { "fridge-1": 9.2, "fridge-2": 3.5 },
  };

  // Ручное создание новой строки запрещено
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: null,
      nextData: sensorRow,
    }),
    false
  );

  // Запись поверх служебного placeholder (_autoSeeded) вручную запрещена
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: { _autoSeeded: true, temperatures: {} },
      nextData: sensorRow,
    }),
    false
  );

  // Изменение температуры вручную запрещено
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        ...sensorRow,
        temperatures: { "fridge-1": 4.0, "fridge-2": 3.5 },
      },
    }),
    false
  );

  // Очистка температуры вручную запрещена
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        ...sensorRow,
        temperatures: { "fridge-1": null, "fridge-2": 3.5 },
      },
    }),
    false
  );

  // Постановка отметки «обсл»/«рем» вручную запрещена
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        ...sensorRow,
        statuses: { "fridge-1": "repair" },
      },
    }),
    false
  );

  // Подмена фото замера вручную запрещена
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        ...sensorRow,
        readingPhotos: { "fridge-1": "/uploads/readings/0123456789abcdef0123456789abcdef.jpg" },
      },
    }),
    false
  );

  // Перенос записи на другую дату или сотрудника запрещён
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        ...sensorRow,
        corrections: { "fridge-1": "Вызвали мастера" },
      },
      entryMoved: true,
    }),
    false
  );

  // Комментарий к отклонению при неизменных показаниях датчика разрешён (даже если клиент передал null для пустых слотов)
  assert.equal(
    isColdSensorEntryMutationAllowed({
      existingData: sensorRow,
      nextData: {
        responsibleTitle: "Шеф-повар",
        temperatures: { "fridge-1": 9.2, "fridge-2": 3.5, "fridge-3": null },
        corrections: { "fridge-1": "Переложили продукцию, вызвали холодильщика" },
      },
    }),
    true
  );
});

test("pickColdSensorSlotKeys: распределяет показания датчика по 1/2/3 замерам в день", () => {
  assert.equal(pickColdSensorSlotIndex(1, 9), 0);
  assert.equal(pickColdSensorSlotIndex(1, 21), 0);
  assert.equal(pickColdSensorSlotIndex(2, 10), 0);
  assert.equal(pickColdSensorSlotIndex(2, 15), 1);
  assert.equal(pickColdSensorSlotIndex(3, 8), 0);
  assert.equal(pickColdSensorSlotIndex(3, 14), 1);
  assert.equal(pickColdSensorSlotIndex(3, 19), 2);

  const config = {
    equipment: [
      { id: "row-once", sourceEquipmentId: "eq-once", readingMode: "once" },
      { id: "row-twice", sourceEquipmentId: "eq-twice", readingMode: "twice" },
      { id: "row-thrice", sourceEquipmentId: "eq-thrice", readingMode: "thrice" },
    ],
  };

  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-once", 20), ["row-once"]);
  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-twice", 9), ["row-twice"]);
  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-twice", 16), ["row-twice#2"]);
  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-thrice", 10), ["row-thrice"]);
  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-thrice", 13), ["row-thrice#2"]);
  assert.deepEqual(pickColdSensorSlotKeys(config, "eq-thrice", 20), ["row-thrice#3"]);
  assert.deepEqual(pickColdSensorSlotKeys({}, "eq-unlisted", 12), ["eq-unlisted"]);
});

test("все ручные маршруты записи cold_equipment_control защищены проверкой isColdSensorAutoFillEnabled", () => {
  assert.equal(COLD_SENSOR_JOURNAL_CODE, "cold_equipment_control");
  assert.equal(SENSOR_AUTOFILL_LOCKED_CODE, "sensor_autofill_locked");

  const guardedFiles = [
    "src/app/api/journal-documents/[id]/entries/route.ts",
    "src/app/api/journal-documents/[id]/entries/bulk/route.ts",
    "src/app/api/journal-documents/[id]/copy-yesterday/route.ts",
    "src/app/api/journal-documents/[id]/cold-equipment/route.ts",
    "src/app/api/journal-documents/[id]/route.ts",
    "src/app/api/equipment-fill/[equipmentId]/route.ts",
    "src/app/api/dashboard/catch-up/route.ts",
    "src/lib/ai-assistant/actions.ts",
    "src/lib/tasksflow-adapters/cold-equipment.ts",
    "src/lib/external/dispatch.ts",
  ];

  for (const file of guardedFiles) {
    const src = readFileSync(file, "utf8");
    assert.match(src, /isColdSensorAutoFillEnabled/, `${file} must check isColdSensorAutoFillEnabled`);
  }
});


test("sensor mode API enforces device and manager checks, records enable and disable", async () => {
  const ts = await import("typescript");
  const vm = await import("node:vm");
  const source = ts.transpileModule(readFileSync("src/app/api/journals/cold-equipment/sensor-autofill/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let devices: unknown[] = [];
  let manager = true;
  let pointScope: string[] | null = null;
  const writes: unknown[] = [];
  const audits: unknown[] = [];
  const session = { user: { organizationId: "org", get pointScope() { return pointScope; } } };
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    zod: await import("zod"),
    "@/lib/auth-helpers": { requireApiAuth: async () => ({ ok: true, session }), getActiveOrgId: () => "org" },
    "@/lib/audit-log": { recordAuditLog: async (args: unknown) => { audits.push(args); } },
    "@/lib/permission-presets": { isControlGroupMember: () => false },
    "@/lib/point-scope": { isPointScoped: () => Boolean(pointScope?.length), COMPANY_ONLY_API_ERROR: "company only" },
    "@/lib/role-access": { hasFullWorkspaceAccess: () => manager },
    "@/lib/org-journal-settings": { saveOrgJournalSetting: async (...args: unknown[]) => { writes.push(args); } },
    "@/lib/org-trial.server": { orgLockedResponse: async () => null },
    "@/lib/cold-sensor-autofill": { COLD_SENSOR_JOURNAL_CODE, canEnableColdSensorAutoFill },
    "@/lib/cold-sensor-autofill.server": { getColdSensorAutoFillStatus: async () => ({ templateId: "template", fillMode: "per-employee", connectedDevices: devices }) },
  };
  const mod = { exports: {} };
  vm.runInNewContext(source, { exports: mod.exports, module: mod, require: (id: string) => {
    if (!(id in mocks)) throw Error("Unmocked import: " + id);
    return mocks[id];
  } });
  const handler = (mod.exports as { PUT: (req: Request) => Promise<Response> }).PUT;
  const send = (enabled: boolean) => handler(new Request("https://fixture.invalid/api", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
  }));
  assert.equal((await send(true)).status, 400);
  assert.equal(writes.length, 0);
  devices = [{ equipmentId: "fridge" }];
  manager = false;
  assert.equal((await send(true)).status, 403);
  manager = true;
  pointScope = ["point-b"];
  assert.equal((await send(true)).status, 403);
  pointScope = null;
  assert.equal((await send(true)).status, 200);
  devices = [];
  assert.equal((await send(false)).status, 200);
  assert.equal(writes.length, 2);
  assert.equal(audits.length, 2);
});
