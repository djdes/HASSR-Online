import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { preferredSmartLifeConnection, primarySmartLifeConnections, smartLifeBindingReading, showSmartLifeStartForm, smartLifeTemperature, smartLifeQrExpired, isSmartLifeQrPayload, type SmartLifeDevice } from "./smartlife-policy";
import { isSmartLifeAccountAction, smartLifeAccess } from "./smartlife-access";

const now = new Date("2026-12-03T12:00:00Z");
const sample = (state: string, unit = "°C", timestamp = now.toISOString()): SmartLifeDevice => ({ entityId: "sensor.mine", name: "Freezer", state, unit, timestamp });

test("an existing authorized account opens ahead of a newer failed attempt without starting another flow", () => {
  assert.deepEqual(primarySmartLifeConnections([{ id: "old-failure", status: "unavailable" }, { id: "real", status: "connected" }]).map(c => c.id), ["real"]);
  assert.equal(preferredSmartLifeConnection([{ id: "failed", status: "preparing" }, { id: "authorized", status: "connected" }]), "authorized");
  assert.equal(preferredSmartLifeConnection([{ id: "pending", status: "qr" }]), "pending");
  assert.equal(preferredSmartLifeConnection([]), "");
  assert.equal(showSmartLifeStartForm("authorized", "unavailable", "connected"), false);
  assert.equal(showSmartLifeStartForm("authorized", "unavailable", "reauth"), false);
  assert.equal(showSmartLifeStartForm("failed", "unavailable", "preparing"), true);
  assert.equal(showSmartLifeStartForm("", undefined, undefined), true);
  assert.equal(showSmartLifeStartForm("authorized", "connected", "connected"), false);
});

test("equipment freshness uses real binding samples independently of journal delivery", () => {
  const binding = { lastValue: -18, lastReadingAt: now, connection: { status: "connected" } };
  assert.deepEqual(smartLifeBindingReading(binding, now.getTime()), { temp: -18, time: now, online: true });
  assert.equal(smartLifeBindingReading({ ...binding, lastValue: 0 }, now.getTime())?.temp, 0);
  assert.equal(smartLifeBindingReading(binding, now.getTime() + 121 * 60000)?.online, false);
  assert.equal(smartLifeBindingReading({ ...binding, connection: { status: "reauth" } }, now.getTime())?.online, false);
  assert.equal(smartLifeBindingReading({ ...binding, lastValue: null }, now.getTime()), null);
  assert.equal(smartLifeBindingReading({ ...binding, lastReadingAt: null }, now.getTime()), null);
  assert.equal(smartLifeBindingReading(binding, now.getTime() - 600000)?.online, false);
});

test("temperature preserves real timestamps and zero/negative values, converting Fahrenheit once", () => {
  assert.deepEqual(smartLifeTemperature(sample("-18"), now), { value: -18, timestamp: now.toISOString() });
  assert.equal(smartLifeTemperature(sample("0"), now)?.value, 0);
  assert.equal(smartLifeTemperature(sample("32", "°F"), now)?.value, 0);
  assert.equal(smartLifeTemperature(sample("-4", "°F"), now)?.value, -20);
  assert.equal(smartLifeTemperature(sample("4", "°C", "2026-12-03T11:00:00Z"), now)?.timestamp, "2026-12-03T11:00:00.000Z");
});

test("unavailable, stale, future, nonfinite and unknown-unit states are never journal measurements", () => {
  for (const value of ["", " ", "unknown", "unavailable", "NaN", "Infinity", "-274", "1001"]) assert.equal(smartLifeTemperature(sample(value), now), null);
  assert.equal(smartLifeTemperature(sample("-18", "K"), now), null);
  assert.equal(smartLifeTemperature(sample("-18", "°C", "bad"), now), null);
  assert.equal(smartLifeTemperature(sample("-18", "°C", "2026-12-03T09:59:59Z"), now), null);
  assert.equal(smartLifeTemperature(sample("-18", "°C", "2026-12-03T12:05:01Z"), now), null);
  assert.ok(smartLifeTemperature(sample("-18", "°C", "2026-12-03T10:00:00Z"), now));
});

test("QR payload is provider-issued, bounded and expires at its deadline", () => {
  assert.equal(isSmartLifeQrPayload("tuyaSmart--qrLogin?token=valid_12345678"), true);
  assert.equal(isSmartLifeQrPayload("https://arbitrary.invalid/?token=valid_12345678"), false);
  assert.equal(isSmartLifeQrPayload("tuyaSmart--qrLogin?token="), false);
  assert.equal(smartLifeQrExpired(null, now), true);
  assert.equal(smartLifeQrExpired(now, now), true);
  assert.equal(smartLifeQrExpired(new Date(now.getTime() + 1), now), false);
});

function executeRoute(file: string, mocks: Record<string, unknown>) {
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, { exports: module.exports, module, Date, URL, Request, console, require: (id: string) => {
    if (!(id in mocks)) throw Error("Unmocked import: " + id);
    return mocks[id];
  } });
  return module.exports as { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
}

function onboardingFixture(options: { role?: string; pointScoped?: boolean; noSession?: boolean; providerUnavailable?: boolean; statusUnavailable?: boolean } = {}) {
  const providerCalls: unknown[][] = [];
  const writes: unknown[] = [];
  const removed: string[] = [];
  const qrValues: string[] = [];
  const created: string[] = [];
  const statusUpdates: string[] = [];
  class FixtureProviderError extends Error { readonly code = "unavailable"; }
  const records = [
    { id: "mine", organizationId: "acting-org", status: "connected", qrExpiresAt: new Date(Date.now() + 60_000) },
    { id: "foreign", organizationId: "other-org", status: "connected", qrExpiresAt: new Date(Date.now() + 60_000) },
    { id: "expired", organizationId: "acting-org", status: "qr", qrExpiresAt: new Date(0) },
    { id: "pending", organizationId: "acting-org", status: "preparing", qrExpiresAt: null },
  ];
  const equipments = [{ id: "eq", type: "freezer", name: "Freezer", tuyaDeviceId: null, area: { organizationId: "acting-org", buildingId: "point" } },
    { id: "other-eq", type: "freezer", name: "Other", tuyaDeviceId: null, area: { organizationId: "other-org", buildingId: "other-point" } },
    { id: "legacy-eq", type: "freezer", name: "Legacy", tuyaDeviceId: "legacy-device", area: { organizationId: "acting-org", buildingId: "point" } }];
  const bindings = [
    { id: "binding-mine", connectionId: "mine", equipmentId: "eq", sensorMappingId: "owned-mapping" },
    { id: "binding-other", connectionId: "foreign", equipmentId: "other-eq", sensorMappingId: "foreign-mapping" },
  ];
  const db = {
    smartLifeConnection: {
      findFirst: async (q: { where: { id: string; organizationId: string } }) => {
        assert.equal(q.where.organizationId, "acting-org");
        return records.find((r) => r.id === q.where.id && r.organizationId === q.where.organizationId) || null;
      },
      findMany: async (q: { where: { organizationId: string } }) => { assert.equal(q.where.organizationId, "acting-org"); return records.filter((r) => r.organizationId === q.where.organizationId); },
      updateMany: async (q: { where: { id: string; organizationId: string; status?: { in: string[] } }; data: { status: string } }) => {
        assert.equal(q.where.organizationId, "acting-org");
        const record = records.find((r) => r.id === q.where.id && r.organizationId === q.where.organizationId
          && (!q.where.status || q.where.status.in.includes(r.status)));
        if (!record) return { count: 0 };
        record.status = q.data.status; statusUpdates.push(record.id);
        return { count: 1 };
      },
      count: async () => 1,
      create: async (q: { data: { organizationId: string } }) => {
        assert.equal(q.data.organizationId, "acting-org");
        const record = { id: "new-connection", organizationId: q.data.organizationId, status: "preparing", qrExpiresAt: new Date(Date.now() + 180_000) };
        records.push(record); created.push(record.id); return record;
      },
    },
    equipment: { findFirst: async (q: { where: { id: string; area: { organizationId: string } } }) => {
      assert.equal(q.where.area.organizationId, "acting-org");
      return equipments.find((e) => e.id === q.where.id && e.area.organizationId === q.where.area.organizationId) || null;
    } },
    journalTemplate: { findUniqueOrThrow: async () => ({ id: "cold" }) },
    equipmentSensorMapping: { findUnique: async () => null, create: async () => ({ id: "mapping" }),
      deleteMany: async (q: { where: { id: string; equipment: { area: { organizationId: string } } } }) => {
        assert.equal(q.where.equipment.area.organizationId, "acting-org"); removed.push(q.where.id); return { count: 1 };
      },
    },
    smartLifeSwitchBinding: { deleteMany: async (q: { where: { connection: { organizationId: string } } }) => {
      assert.equal(q.where.connection.organizationId, "acting-org"); return { count: 0 };
    } },
    smartLifeSensorBinding: {
      create: async (q: unknown) => { writes.push(q); },
      findFirst: async (q: { where: { id: string; connectionId: string; connection: { organizationId: string } } }) => {
        assert.equal(q.where.connection.organizationId, "acting-org");
        return bindings.find((b) => b.id === q.where.id && b.connectionId === q.where.connectionId) || null;
      },
      findMany: async (q: { where: { id?: string; connectionId: string; connection: { organizationId: string } } }) => {
        assert.equal(q.where.connection.organizationId, "acting-org");
        return bindings.filter((b) => b.connectionId === q.where.connectionId && (!q.where.id || b.id === q.where.id));
      },
      deleteMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  const handlers = executeRoute("src/app/api/settings/smartlife/route.ts", {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "next-intl/server": { getTranslations: async () => (key: string) => key },
    zod: { z }, qrcode: { toDataURL: async (payload: string) => { qrValues.push(payload); return "data:image/png;base64,test"; } },
    "@/lib/server-session": { getServerSession: async () => options.noSession ? null : { user: { role: options.role || "owner", organizationId: "base-org" } } },
    "@/lib/auth": { authOptions: {} },
    "@/lib/auth-helpers": { getActiveOrgId: () => "acting-org" },
    "@/lib/db": { db },
    // Настоящее правило доступа (этап 3) — с точками из фикстуры.
    "@/lib/smartlife-access": {
      isSmartLifeAccountAction,
      smartLifeAccess: (user: { role: string }) => smartLifeAccess({ ...user, pointScope: options.pointScoped ? ["point"] : null }),
    },
    "@/lib/point-objects.server": { objectVisibleToSession: async () => true },
    "@/lib/billing.server": { checkPlanFeature: async () => ({ ok: true }) },
    "@/lib/smartlife-provider": { SmartLifeProviderError: FixtureProviderError, smartLifeBridge: async (...args: unknown[]) => {
      assert.equal(args[0], "acting-org"); assert.notEqual(args[1], "foreign"); providerCalls.push(args);
      if (options.providerUnavailable && args[2] === "start") throw new FixtureProviderError();
      if (options.statusUnavailable && args[2] === "status") return { status: "unavailable" };
      if (args[1] === "new-connection" && args[2] === "status") return { status: "qr", qrPayload: "tuyaSmart--qrLogin?token=fixture_valid_12345678", expiresAt: new Date(Date.now() + 180_000).toISOString() };
      return { status: "connected", devices: [sample("-18", "°C", new Date().toISOString())] };
    } },
    "@/lib/smartlife-policy": { smartLifeQrExpired, smartLifeTemperature, validLampSchedule: () => true, lampDisplayState: () => "off" },
    "@/lib/smartlife-lamp.server": { commandLampPlug: async () => ({ ok: true }) },
    "@/lib/uv-lamp": { isUvLampEquipment: () => false },
    "@/lib/advisory-lock": { withAdvisoryTryLock: async (_key: string, fn: () => Promise<unknown>) => ({ acquired: true, value: await fn() }) },
    "@/lib/audit-log": { recordAuditLog: async () => {} },
  });
  return { providerCalls, writes, removed, qrValues, created, statusUpdates, records,
    get: (id?: string) => handlers.GET(new Request("https://fixture.invalid/api/settings/smartlife" + (id ? `?connectionId=${id}` : ""))),
    post: (body: unknown) => handlers.POST(new Request("https://fixture.invalid/api/settings/smartlife", { method: "POST", body: JSON.stringify(body) })),
  };
}

test("failed preparation becomes unavailable while authorized accounts retain collection retries", async () => {
  const f = onboardingFixture({ statusUnavailable: true });
  const failed = await f.get("pending");
  assert.equal(failed.status, 200);
  assert.equal((await failed.json()).status, "unavailable");
  assert.equal(f.records.find((r) => r.id === "pending")?.status, "unavailable");
  const authorized = await f.get("mine");
  assert.equal((await authorized.json()).status, "unavailable");
  assert.equal(f.records.find((r) => r.id === "mine")?.status, "connected");
  assert.deepEqual(f.statusUpdates, ["pending"]);
  assert.equal(f.providerCalls.length, 2);
  assert.ok(f.providerCalls.every((call) => call[2] === "status"));
  assert.equal(f.created.length, 0);
});

test("onboarding denies employees, unauthenticated and point-only managers before querying a provider", async () => {
  for (const options of [{ role: "cook" }, { noSession: true }, { pointScoped: true }]) {
    const f = onboardingFixture(options);
    assert.equal((await f.get("mine")).status, 403);
    assert.equal((await f.post({ action: "confirm", connectionId: "mine" })).status, 403);
    assert.equal(f.providerCalls.length, 0);
  }
});

test("шеф привязывает датчики, но аккаунт подключает и отключает только «Администратор» (этап 3)", async () => {
  const f = onboardingFixture({ role: "head_chef" });
  assert.equal((await f.get()).status, 200);
  for (const action of [
    { action: "start", userCode: "USER1234", label: "Шеф" },
    { action: "confirm", connectionId: "mine" },
    { action: "disconnect", connectionId: "mine" },
  ]) assert.equal((await f.post(action)).status, 403, action.action);
  assert.equal(f.providerCalls.length, 0);
  assert.equal(f.created.length, 0);
  assert.equal((await f.post({ action: "bind", connectionId: "mine", equipmentId: "eq", entityId: "sensor.mine" })).status, 200);
  assert.equal(f.writes.length, 1);
});

test("правило Smart Life: наблюдатель и контроль-группа не работают с датчиками, точка — тоже", () => {
  assert.deepEqual(smartLifeAccess({ role: "owner" }), { manage: true, connect: true });
  assert.deepEqual(smartLifeAccess({ role: "owner", isRoot: true }), { manage: true, connect: true });
  assert.deepEqual(smartLifeAccess({ role: "head_chef" }), { manage: true, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "owner", permissionPreset: "head_chef" }), { manage: true, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "owner", permissionPreset: "observer" }), { manage: false, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "manager", permissionPreset: "control_group" }), { manage: false, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "owner", partnerAccess: { level: "view" } }), { manage: false, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "owner", partnerAccess: { level: "edit" } }), { manage: true, connect: true });
  assert.deepEqual(smartLifeAccess({ role: "owner", pointScope: ["p1"] }), { manage: false, connect: false });
  assert.deepEqual(smartLifeAccess({ role: "cook" }), { manage: false, connect: false });
  assert.equal(isSmartLifeAccountAction("start"), true);
  assert.equal(isSmartLifeAccountAction("bind"), false);
});

test("forged organization connection IDs fail for every action before provider operations", async () => {
  const f = onboardingFixture();
  assert.equal((await f.get("foreign")).status, 404);
  for (const action of [
    { action: "confirm" }, { action: "disconnect" }, { action: "unbind", bindingId: "b" },
    { action: "bind", equipmentId: "eq", entityId: "sensor.mine" },
    { action: "start", userCode: "USER1234", label: "Other" },
  ]) assert.equal((await f.post({ ...action, connectionId: "foreign" })).status, 404);
  assert.equal(f.providerCalls.length, 0); assert.equal(f.writes.length, 0);
});

test("binding requires equipment and entity ownership while respecting impersonated organization", async () => {
  const f = onboardingFixture();
  assert.equal((await f.post({ action: "bind", connectionId: "mine", equipmentId: "other-eq", entityId: "sensor.mine" })).status, 404);
  assert.equal(f.providerCalls.length, 0);
  assert.equal((await f.post({ action: "bind", connectionId: "mine", equipmentId: "eq", entityId: "sensor.foreign" })).status, 404);
  assert.equal(f.writes.length, 0);
  assert.equal((await f.post({ action: "bind", connectionId: "mine", equipmentId: "eq", entityId: "sensor.mine" })).status, 200);
  assert.equal(f.writes.length, 1);
  const snapshot = (f.writes[0] as { data: { lastReadingAt: Date; lastValue: number } }).data;
  assert.equal(snapshot.lastValue, -18);
  assert.ok(snapshot.lastReadingAt.getTime() > Date.now() - 60000);
  assert.equal((await f.get()).status, 200);
});

test("expired scan confirmation never reaches the provider", async () => {
  const f = onboardingFixture();
  assert.equal((await f.post({ action: "confirm", connectionId: "expired" })).status, 410);
  assert.equal(f.providerCalls.length, 0);
});

test("starting authorization creates an active-org record and renders only the provider-issued QR", async () => {
  const f = onboardingFixture();
  const response = await f.post({ action: "start", label: "My production", userCode: "USERCODE" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.connectionId, "new-connection");
  assert.equal(body.qrDataUrl, "data:image/png;base64,test");
  assert.deepEqual(f.qrValues, ["tuyaSmart--qrLogin?token=fixture_valid_12345678"]);
  assert.equal(f.providerCalls[0][3], "USERCODE");
});

test("forged binding IDs cannot be removed, disconnect only cleans the connector's owned mapping", async () => {
  const f = onboardingFixture();
  assert.equal((await f.post({ action: "unbind", connectionId: "mine", bindingId: "binding-other" })).status, 404);
  assert.equal(f.providerCalls.length, 0); assert.deepEqual(f.removed, []);
  assert.equal((await f.post({ action: "disconnect", connectionId: "mine" })).status, 200);
  assert.deepEqual(f.removed, ["owned-mapping"]);
  assert.equal(f.providerCalls[0][1], "mine");
});

test("legacy Tuya association must be explicitly removed before binding a second writer", async () => {
  const f = onboardingFixture();
  assert.equal((await f.post({ action: "bind", connectionId: "mine", equipmentId: "legacy-eq", entityId: "sensor.mine" })).status, 409);
  assert.equal(f.providerCalls.length, 0); assert.equal(f.writes.length, 0);
});

test("an unavailable start returns its own connection ID so retries don't create more records", async () => {
  const f = onboardingFixture({ providerUnavailable: true });
  const response = await f.post({ action: "start", label: "Production", userCode: "USERCODE" });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.connectionId, "new-connection");
  assert.equal(body.code, "unavailable");
  assert.deepEqual(f.qrValues, []);
  assert.equal((await f.post({ action: "start", connectionId: body.connectionId, label: "Production", userCode: "USERCODE" })).status, 503);
  assert.equal(f.providerCalls.length, 2);
  assert.equal(f.created.length, 1);
});

function collectionFixture({ writtenAt = null as Date | null, enabled = true, entries = 1 } = {}) {
  const writes: { org: string; body: Record<string, unknown> }[] = [];
  const updates: unknown[] = [];
  const date = new Date();
  const db = {
    smartLifeConnection: {
      findMany: async () => [{ id: "connA", organizationId: "orgA" }, { id: "connB", organizationId: "orgB" }],
      updateMany: async () => ({ count: 1 }),
    },
    smartLifeSensorBinding: {
      findMany: async (q: { where: { connectionId: string; connection: { organizationId: string }; equipment: { area: { organizationId: string } } } }) => {
        const org = q.where.connection.organizationId;
        assert.equal(q.where.equipment.area.organizationId, org);
        return [{ id: `binding-${org}`, equipmentId: `eq-${org}`, entityId: "sensor.mine", lastReadingAt: null, lastWrittenAt: writtenAt }];
      },
      updateMany: async (q: unknown) => { updates.push(q); return { count: 1 }; },
    },
    equipmentSensorMapping: { updateMany: async (q: unknown) => { updates.push(q); } },
    organization: { findUniqueOrThrow: async (q: { where: { id: string } }) => ({ externalApiToken: `token-${q.where.id}` }) },
  };
  const handlers = executeRoute("src/app/api/cron/smartlife-pull/route.ts", {
    "node:crypto": { randomBytes: () => { throw Error("Existing org token must not rotate"); } },
    "next/server": { NextResponse: { json: Response.json } }, "@/lib/db": { db },
    "@/lib/cron-auth": { checkCronSecret: () => null },
    "@/lib/advisory-lock": { withAdvisoryTryLock: async (_key: string, fn: () => Promise<unknown>) => ({ acquired: true, value: await fn() }) },
    "@/lib/smartlife-provider": { smartLifeBridge: async (org: string, id: string) => {
      assert.equal(id, org === "orgA" ? "connA" : "connB");
      return { status: "connected", devices: [sample("-18", "°C", date.toISOString())] };
    } },
    "@/lib/smartlife-policy": { smartLifeTemperature },
    "@/lib/smartlife-lamp.server": { syncLampSwitches: async () => ({ commands: 0, sessions: 0 }) },
    "@/lib/cold-sensor-autofill.server": { isColdSensorAutoFillEnabled: async (org: string) => org === "orgA" && enabled },
    "@/lib/billing.server": { hasPlanFeature: async () => true },
    "@/lib/org-trial.server": { lockedOrganizationIds: async () => new Set() },
    "@/app/api/external/sensors/route": { POST: async (request: Request) => {
      const body = await request.json();
      const org = request.headers.get("authorization")!.replace("Bearer token-", "");
      assert.equal(body.equipmentId, `eq-${org}`); assert.equal(body.timestamp, date.toISOString());
      writes.push({ org, body }); return Response.json({ entriesWritten: entries });
    } },
  });
  return { writes, updates, run: () => handlers.GET(new Request("https://fixture.invalid/api/cron/smartlife-pull")) };
}

test("collector scopes each connection and token, writes enabled journals only and preserves original timestamp", async () => {
  const f = collectionFixture(); const response = await f.run();
  assert.equal(response.status, 200);
  assert.equal(f.writes.length, 1); assert.equal(f.writes[0].org, "orgA");
  assert.equal((await response.json()).entries, 1);
});

test("a repeated sample cannot be written again, and a disabled sensor mode never writes a journal", async () => {
  const repeated = collectionFixture({ writtenAt: new Date(Date.now() + 1000) }); await repeated.run();
  assert.equal(repeated.writes.length, 0);
  const manual = collectionFixture({ enabled: false }); await manual.run(); assert.equal(manual.writes.length, 0);
});

test("no active journal receipt is never marked as delivered", async () => {
  const f = collectionFixture({ entries: 0 }); await f.run();
  assert.equal(f.writes.length, 1);
  for (const update of f.updates) assert.equal("lastWrittenAt" in (update as { data: Record<string, unknown> }).data, false);
});

test("lamp plug actions validate ownership, lamp type and schedule before any provider call", async () => {
  const f = onboardingFixture();
  assert.equal((await f.post({ action: "lampPower", connectionId: "foreign", bindingId: "b", on: true })).status, 404);
  assert.equal((await f.post({ action: "bindLamp", connectionId: "mine", equipmentId: "eq", entityId: "sensor.mine" })).status, 400);
  assert.equal((await f.post({ action: "lampSchedule", connectionId: "mine", bindingId: "b", scheduleOn: "7:00", scheduleMinutes: "30" })).status, 400);
  assert.equal(f.providerCalls.length, 0);
});
