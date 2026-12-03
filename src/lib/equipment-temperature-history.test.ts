import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { equipmentTemperatureHistory, temperatureCollectionTemplate, TEMPERATURE_HISTORY_CODES } from "./equipment-temperature-history";

test("collection prefers the current template and supports legacy-only deployments", () => {
  assert.equal(temperatureCollectionTemplate([{ code: "temp_control" }, { code: "cold_equipment_control" }])?.code, "cold_equipment_control");
  assert.equal(temperatureCollectionTemplate([{ code: "temp_control" }])?.code, "temp_control");
  assert.equal(temperatureCollectionTemplate([]), null);
});

test("history preserves zero/negative readings but never fabricates zero from missing data", () => {
  const at = new Date("2026-12-03T10:00:00Z");
  const entries = [null, {}, [], { temperature: "" }, { temperature: false }, { temperature: "bad" },
    { temperature: 0 }, { temperature: "-18", humidity: "bad" }].map(data => ({ createdAt: at, data }));
  assert.deepEqual(equipmentTemperatureHistory(entries, [], new Date(0)).map(p => [p.temperature, p.humidity]), [[0, null], [-18, null]]);
});

test("current mappings merge with legacy history, deduplicate and never attach stale humidity", () => {
  const a = new Date("2026-12-03T09:00:00Z"), b = new Date("2026-12-03T10:00:00Z");
  const mappings = [
    { templateId: "current", readingType: "temperature", lastReadingAt: b, lastValue: "4.2" },
    { templateId: "current", readingType: "humidity", lastReadingAt: a, lastValue: "60" },
    { templateId: "legacy", readingType: "temperature", lastReadingAt: a, lastValue: "0" },
  ];
  const points = equipmentTemperatureHistory([{ createdAt: a, data: { temperature: 0, humidity: 55 } }], mappings, a);
  assert.deepEqual(points, [
    { time: a.toISOString(), temperature: 0, humidity: 55 },
    { time: b.toISOString(), temperature: 4.2, humidity: null },
  ]);
  assert.equal(equipmentTemperatureHistory([], mappings, b).length, 1);
  assert.deepEqual(equipmentTemperatureHistory([], [{ ...mappings[0], lastReadingAt: null }], a), []);
});

function chartFixture(options: { noSession?: boolean; otherOrg?: boolean; deniedPoint?: boolean; empty?: boolean } = {}) {
  const session = options.noSession ? null : { user: { organizationId: "base-org" } };
  let historyReads = 0;
  const at = new Date();
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/server-session": { getServerSession: async () => session },
    "@/lib/auth": { authOptions: {} },
    "@/lib/auth-helpers": { getActiveOrgId: () => "acting-org" },
    "@/lib/point-objects.server": { objectVisibleToSession: async () => !options.deniedPoint },
    "@/lib/equipment-temperature-history": { equipmentTemperatureHistory, TEMPERATURE_HISTORY_CODES },
    "@/lib/db": { db: {
      equipment: { findFirst: async (q: { where: { area: { organizationId: string } } }) => {
        assert.equal(q.where.area.organizationId, "acting-org");
        return { name: "Fridge", tempMin: 0, tempMax: 8, area: { organizationId: options.otherOrg ? "other" : "acting-org", buildingId: "point" },
          sensorMappings: options.empty ? [] : [{ templateId: "cold", readingType: "temperature", lastReadingAt: at, lastValue: "4.2" }] };
      } },
      journalTemplate: { findUnique: async () => { throw Error("retired template must not be required"); } },
      journalEntry: { findMany: async (q: { where: { organizationId: string; equipmentId: string; template: { code: { in: string[] } } } }) => {
        historyReads++;
        assert.equal(q.where.organizationId, "acting-org");
        assert.equal(q.where.equipmentId, "eq");
        assert.ok(q.where.template.code.in.includes("cold_equipment_control"));
        assert.ok(q.where.template.code.in.includes("temp_control"));
        return [];
      } },
    } },
  };
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/app/api/charts/temperature/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports: module.exports, module, Date, URL, console, require: (id: string) => {
    if (!(id in mocks)) throw Error("Unmocked import: " + id);
    return mocks[id];
  } });
  const handler = (module.exports as { GET: (r: Request) => Promise<Response> }).GET;
  return { get: (query = "equipmentId=eq") => handler(new Request("https://fixture.invalid/api/charts/temperature?" + query)), reads: () => historyReads };
}

test("chart works without temp_control and returns the actual latest sensor reading", async () => {
  const f = chartFixture(); const response = await f.get();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.points[0].temperature, 4.2);
  assert.equal(body.equipment.name, "Fridge");
});

test("chart returns empty points before any actual readings arrive", async () => {
  const response = await chartFixture({ empty: true }).get();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).points, []);
});

test("chart denies unauthenticated, foreign-organization and foreign-point requests before reading history", async () => {
  for (const [options, expected] of [[{ noSession: true }, 401], [{ otherOrg: true }, 404], [{ deniedPoint: true }, 404]] as const) {
    const f = chartFixture(options); assert.equal((await f.get()).status, expected); assert.equal(f.reads(), 0);
  }
  assert.equal((await chartFixture().get("equipmentId=eq&period=wrong")).status, 400);
});

test("collector no longer requires a unique temp_control lookup; equipment uses real mapping timestamps", () => {
  const collect = readFileSync("src/app/api/tuya/collect/route.ts", "utf8");
  assert.match(collect, /temperatureCollectionTemplate\(await db\.journalTemplate\.findMany/);
  const equipment = readFileSync("src/app/(dashboard)/settings/equipment/page.tsx", "utf8");
  assert.match(equipment, /equipmentTemperatureHistory\(entry \? \[entry\] : \[\], item.sensorMappings/);
  assert.match(equipment, /minutesAgo !== null && minutesAgo <= 120/);
});


test("collector writes and mirrors a real reading with only the current template installed", async () => {
  let writes = 0, mirrors = 0;
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/db": { db: {
      equipment: { findMany: async () => [{ id: "eq", name: "Fridge", tuyaDeviceId: "sensor", areaId: "area", tempMin: 0, tempMax: 8, area: { organizationId: "org", buildingId: "point" } }] },
      journalTemplate: { findMany: async () => [{ id: "current", code: "cold_equipment_control" }] },
      user: { findMany: async () => [{ id: "manager" }] },
      journalEntry: { create: async (q: { data: { templateId: string; organizationId: string } }) => {
        assert.equal(q.data.templateId, "current"); assert.equal(q.data.organizationId, "org"); writes++; return { id: "entry" };
      } },
    } },
    "@/lib/temperature-deviations": { processTemperatureReading: async () => {}, subjectKeyForEquipment: () => "eq" },
    "@/lib/tuya": { getDeviceTemperature: async () => ({ temperature: 4.2, humidity: 55 }) },
    "@/lib/user-roles": { MANAGER_ROLES: ["owner"], getDbRoleValuesWithLegacy: () => ["owner"] },
    "@/lib/iot-auto-fill": { autofillColdEquipmentReading: async () => { mirrors++; return 1; }, autofillClimateReading: async () => 0 },
    "@/lib/capa-auto-detect": { detectTemperatureCapas: async () => ({ created: 0 }) },
    "@/lib/timing-safe": { timingSafeEqualStrings: () => true },
    "@/lib/billing.server": { hasPlanFeature: async () => true },
    "@/lib/sensor-point": { pickPointSigner: (users: unknown[]) => users[0] },
    "@/lib/equipment-temperature-history": { temperatureCollectionTemplate },
  };
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/app/api/tuya/collect/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports: module.exports, module, URL, console, process: { env: { TUYA_CRON_SECRET: "fixture" } }, require: (id: string) => {
    if (!(id in mocks)) throw Error("Unmocked import: " + id);
    return mocks[id];
  } });
  const response = await (module.exports as { POST: (r: Request) => Promise<Response> }).POST(new Request("https://fixture.invalid/api/tuya/collect?secret=fixture"));
  assert.equal(response.status, 200); assert.equal((await response.json()).collected, 1);
  assert.equal(writes, 1); assert.equal(mirrors, 1);
});
