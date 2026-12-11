import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { Bridge, authorized, bridgeToken, createBridgeServer, qrFromFlow, switchDevices, temperatureDevices } from "./smartlife-bridge.mjs";

const flow = (id) => ({ type: "form", step_id: "scan", flow_id: id, data_schema: [{ name: "QR", selector: { qr_code: { data: `tuyaSmart--qrLogin?token=token_${id}_12345678` } } }] });
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "wesetup-smartlife-test-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("wesetup-smartlife-test-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  let now = Date.now();
  const calls = [];
  const adapter = {
    ensure: async (org) => { calls.push(["ensure", org.id]); },
    start: async (org, code) => { calls.push(["start", org.id, code]); return flow(org.id); },
    confirm: async (org, flowId) => { calls.push(["confirm", org.id, flowId]); return { type: "create_entry", result: { entry_id: `${org.id}-entry` } }; },
    removeFlow: async (org, id) => { calls.push(["removeFlow", org.id, id]); },
    removeEntry: async (org, id) => { calls.push(["removeEntry", org.id, id]); },
    entries: async (org) => [{ entry_id: `${org.id}-entry`, domain: "tuya", state: "loaded" }],
    registry: async (org) => [
      { entity_id: "sensor.mine", config_entry_id: `${org.id}-entry` },
      { entity_id: "sensor.other", config_entry_id: "unrelated-entry" },
    ],
    states: async () => ["mine", "other"].map((id) => ({ entity_id: `sensor.${id}`, state: "-18", attributes: { device_class: "temperature", unit_of_measurement: "°C" }, last_reported: new Date(now).toISOString() })),
  };
  const bridge = new Bridge({ root, python: "unused", adapter, now: () => now });
  const ready = async (org, id) => { await bridge.start(org, id, "USER1234"); await bridge.serial(org, async () => {}); };
  return { bridge, adapter, calls, root, ready, advance: (ms) => { now += ms; } };
}

test("bridge auth rejects omitted/malformed bearer and derives the same private token deterministically", () => {
  const key = bridgeToken({ NEXTAUTH_SECRET: "long-enough-private-secret-value" });
  assert.equal(authorized(`Bearer ${key}`, key), true);
  assert.equal(authorized(key, key), false);
  assert.equal(authorized(`Bearer ${key}x`, key), false);
  assert.equal(authorized(undefined, key), false);
  assert.throws(() => bridgeToken({}));
  assert.equal(bridgeToken({ INTEGRATION_KEY_SECRET: "another-long-private-secret-value" }), bridgeToken({ INTEGRATION_KEY_SECRET: "another-long-private-secret-value" }));
});

test("two tenants can reuse a connection ID without sharing QR, flows or devices", async (t) => {
  const f = await fixture(t);
  await Promise.all([f.ready("orgA", "same-id"), f.ready("orgB", "same-id")]);
  assert.notEqual((await f.bridge.status("orgA", "same-id")).qrPayload, (await f.bridge.status("orgB", "same-id")).qrPayload);
  assert.equal(f.calls.filter(([name]) => name === "confirm").length, 0);
  // Merely polling never submits a scan or regenerates its QR.
  const before = await f.bridge.status("orgA", "same-id");
  assert.deepEqual(await f.bridge.status("orgA", "same-id"), before);
  await f.bridge.confirm("orgA", "same-id");
  assert.equal((await f.bridge.status("orgB", "same-id")).status, "qr");
  assert.deepEqual((await f.bridge.devices("orgA", "same-id")).devices.map((d) => d.entityId), ["sensor.mine"]);
  assert.deepEqual((await f.bridge.devices("orgB", "same-id")).devices, []);
  assert.equal((await f.bridge.status("orgB", "foreign-id")).status, "disconnected");
  const dirs = await fs.readdir(f.root);
  assert.deepEqual(dirs.sort(), ["orgA", "orgB"]);
});

test("expired scans cannot authorize, can be renewed, and disconnect revokes only the chosen tenant entry", async (t) => {
  const f = await fixture(t);
  await f.ready("orgA", "account");
  f.advance(180_001);
  assert.equal((await f.bridge.status("orgA", "account")).status, "expired");
  assert.equal((await f.bridge.confirm("orgA", "account")).status, "expired");
  assert.equal(f.calls.filter(([name]) => name === "confirm").length, 0);
  await f.ready("orgA", "account");
  assert.equal((await f.bridge.confirm("orgA", "account")).status, "connected");
  await f.ready("orgB", "account"); await f.bridge.confirm("orgB", "account");
  await f.bridge.disconnect("orgA", "account");
  assert.equal((await f.bridge.status("orgA", "account")).status, "disconnected");
  assert.equal((await f.bridge.status("orgB", "account")).status, "connected");
  assert.deepEqual(f.calls.filter(([name]) => name === "removeEntry"), [["removeEntry", "orgA", "orgA-entry"]]);
});

test("concurrent account starts in one organization share one durable tenant state", async (t) => {
  const f = await fixture(t);
  await Promise.all([f.bridge.start("orgA", "first", "USER1111"), f.bridge.start("orgA", "second", "USER2222")]);
  await f.bridge.serial("orgA", async () => {});
  assert.equal((await f.bridge.status("orgA", "first")).status, "qr");
  assert.equal((await f.bridge.status("orgA", "second")).status, "qr");
  const persisted = JSON.parse(await fs.readFile(path.join(f.root, "orgA", "bridge.json"), "utf8"));
  assert.deepEqual(Object.keys(persisted.connections).sort(), ["first", "second"]);
  await assert.rejects(() => f.bridge.start("orgA", "__proto__", "USER1111"));
  await assert.rejects(() => f.bridge.disconnect("orgA", "constructor"));
});

test("unconfirmed scans that rotate QR are exposed as the new QR, never false connected", async (t) => {
  const f = await fixture(t); await f.ready("orgA", "account");
  f.adapter.confirm = async () => flow("renewed");
  const result = await f.bridge.confirm("orgA", "account");
  assert.equal(result.status, "qr"); assert.match(result.qrPayload, /renewed/);
  assert.deepEqual((await f.bridge.devices("orgA", "account")).devices, []);
});

test("different Smart Life accounts in one tenant only expose their own config-entry sensors", async (t) => {
  const f = await fixture(t);
  f.adapter.start = async (_org, code) => flow(code);
  f.adapter.confirm = async (_org, flowId) => ({ type: "create_entry", result: { entry_id: `${flowId}-entry` } });
  f.adapter.entries = async () => ["USER1111", "USER2222"].map((id) => ({ entry_id: `${id}-entry`, domain: "tuya", state: "loaded" }));
  f.adapter.registry = async () => [
    { entity_id: "sensor.mine", config_entry_id: "USER1111-entry" },
    { entity_id: "sensor.other", config_entry_id: "USER2222-entry" },
  ];
  await f.bridge.start("orgA", "first", "USER1111"); await f.bridge.serial("orgA", async () => {});
  await f.bridge.start("orgA", "second", "USER2222"); await f.bridge.serial("orgA", async () => {});
  await f.bridge.confirm("orgA", "first"); await f.bridge.confirm("orgA", "second");
  assert.deepEqual((await f.bridge.devices("orgA", "first")).devices.map((d) => d.entityId), ["sensor.mine"]);
  assert.deepEqual((await f.bridge.devices("orgA", "second")).devices.map((d) => d.entityId), ["sensor.other"]);
});

test("restart expires volatile QR sessions and restores connected organizations independently", async (t) => {
  const f = await fixture(t);
  await f.ready("orgA", "account"); await f.ready("orgB", "account"); await f.bridge.confirm("orgB", "account");
  const restored = new Bridge({ root: f.root, python: "unused", adapter: f.adapter });
  await restored.restore(); await restored.serial("orgB", async () => {});
  assert.equal((await restored.status("orgA", "account")).status, "expired");
  assert.equal((await restored.status("orgB", "account")).status, "connected");
  await assert.rejects(() => restored.load("../other"));
  await assert.rejects(() => restored.start("orgB", "../id", "USER1234"));
});

test("missing provider auth requires reauthentication and cannot leak cached states", async (t) => {
  const f = await fixture(t); await f.ready("orgA", "account"); await f.bridge.confirm("orgA", "account");
  f.adapter.entries = async () => [];
  assert.equal((await f.bridge.status("orgA", "account")).status, "reauth");
  assert.deepEqual((await f.bridge.devices("orgA", "account")).devices, []);
  assert.equal((await f.bridge.start("orgA", "account", "OTHER1234")).status, "reauth");
});

test("wrong user codes are distinct from infrastructure errors and can be retried without leaking provider messages", async (t) => {
  const f = await fixture(t);
  f.adapter.start = async () => ({ type: "form", step_id: "user", flow_id: "invalid-flow", errors: { base: "login_error" }, description_placeholders: { msg: "PRIVATE_PROVIDER_DETAIL" } });
  await f.ready("orgA", "account");
  const state = await f.bridge.status("orgA", "account");
  assert.equal(state.status, "invalid_code");
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE_PROVIDER_DETAIL/);
  f.adapter.start = async () => flow("renewed");
  await f.ready("orgA", "account");
  assert.equal((await f.bridge.status("orgA", "account")).status, "qr");
  assert.deepEqual(f.calls.filter(([name]) => name === "removeFlow"), [["removeFlow", "orgA", "invalid-flow"]]);
});

test("device filter requires the authorized config entry and a temperature sensor", () => {
  assert.throws(() => qrFromFlow({ ...flow("fake"), data_schema: [{ name: "QR", selector: { qr_code: { data: "https://untrusted.invalid/token" } } }] }));
  const registry = [
    { entity_id: "sensor.a", config_entry_id: "mine" },
    { entity_id: "sensor.b", config_entry_id: "other" },
    { entity_id: "sensor.disabled", config_entry_id: "mine", disabled_by: "user" },
  ];
  const states = ["a", "b", "disabled", "unregistered"].map((name) => ({ entity_id: `sensor.${name}`, state: "0", attributes: { device_class: "temperature", unit_of_measurement: "°C" }, last_updated: "2026-12-03T10:00:00Z" }));
  assert.deepEqual(temperatureDevices(registry, states, "mine").map((item) => item.entityId), ["sensor.a"]);
});

test("reauthentication progress uses the authenticated WebSocket command and matches only its entry", async (t) => {
  const f = await fixture(t);
  const actual = new Bridge({ root: f.root, python: "unused" });
  const org = { id: "orgA" };
  actual.adapter.request = async () => { throw Error("No HTTP GET collection endpoint exists for flow progress"); };
  actual.adapter.websocket = async (target, command) => {
    assert.equal(target, org);
    assert.equal(command, "config_entries/flow/progress");
    return [{ context: { source: "reauth", entry_id: "own-entry" } }];
  };
  assert.equal(await actual.adapter.reauth(org, "own-entry"), true);
  assert.equal(await actual.adapter.reauth(org, "another-entry"), false);
});

test("HTTP service rejects unauthenticated, malformed paths and oversized requests before adapter calls", async (t) => {
  const f = await fixture(t); const secret = "test-private-bridge-token";
  const server = createBridgeServer(f.bridge, secret);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url + "/orgs/orgA/connections/id/start", { method: "POST" })).status, 401);
  const headers = { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" };
  assert.equal((await fetch(url + "/orgs/%2e%2e/connections/id/start", { method: "POST", headers, body: "{}" })).status, 404);
  assert.equal((await fetch(url + "/orgs/orgA/connections/id/start", { method: "POST", headers, body: JSON.stringify({ userCode: "x".repeat(5000) }) })).status, 413);
  assert.equal(f.calls.length, 0);
  assert.equal((await fetch(url + "/health", { headers })).status, 200);
});

test("stalled provider push reloads the config entry, throttled, and never while readings are fresh", async (t) => {
  const f = await fixture(t);
  const reloads = [];
  f.adapter.reload = async (org, entryId) => { reloads.push([org.id, entryId]); };
  await f.ready("orgA", "conn"); await f.bridge.confirm("orgA", "conn");
  await f.bridge.devices("orgA", "conn");
  await f.bridge.serial("orgA", async () => {});
  assert.deepEqual(reloads, [], "fresh readings: no reload");
  const frozen = new Date(Date.now()).toISOString();
  f.adapter.states = async () => [{ entity_id: "sensor.mine", state: "19.5", attributes: { device_class: "temperature", unit_of_measurement: "°C" }, last_reported: frozen }];
  f.advance(21 * 60_000);
  await f.bridge.devices("orgA", "conn"); await f.bridge.serial("orgA", async () => {});
  assert.deepEqual(reloads, [["orgA", "orgA-entry"]]);
  f.advance(5 * 60_000);
  await f.bridge.devices("orgA", "conn"); await f.bridge.serial("orgA", async () => {});
  assert.equal(reloads.length, 1, "throttled");
  f.advance(20 * 60_000);
  await f.bridge.devices("orgA", "conn"); await f.bridge.serial("orgA", async () => {});
  assert.equal(reloads.length, 2);
});

test("switch filter exposes only this entry's plugs with a normalized on/off state", () => {
  const registry = [
    { entity_id: "switch.lamp", config_entry_id: "e1", name: "UV" },
    { entity_id: "switch.foreign", config_entry_id: "e2" },
    { entity_id: "switch.off_by_user", config_entry_id: "e1", disabled_by: "user" },
    { entity_id: "sensor.temp", config_entry_id: "e1" },
  ];
  const states = ["lamp", "foreign", "off_by_user"].map((id) => ({ entity_id: `switch.${id}`, state: "on", attributes: {}, last_changed: "2026-12-11T10:00:00Z" }))
    .concat([{ entity_id: "sensor.temp", state: "5", attributes: { device_class: "temperature" } }]);
  assert.deepEqual(switchDevices(registry, states, "e1"), [{ entityId: "switch.lamp", name: "UV", state: "on", timestamp: "2026-12-11T10:00:00Z" }]);
  assert.equal(switchDevices(registry, [{ ...states[0], state: "unknown" }], "e1")[0].state, "unavailable");
});

test("switch commands only reach plugs of the chosen connection's entry", async (t) => {
  const f = await fixture(t);
  const services = [];
  f.adapter.registry = async (org) => [
    { entity_id: "switch.lamp", config_entry_id: `${org.id}-entry` },
    { entity_id: "switch.foreign", config_entry_id: "unrelated-entry" },
  ];
  f.adapter.service = async (org, domain, service, data) => { services.push([org.id, domain, service, data.entity_id]); };
  assert.deepEqual(await f.bridge.switch("orgA", "c1", { entityId: "switch.lamp", on: true }), { status: "disconnected" });
  await f.ready("orgA", "c1"); await f.bridge.confirm("orgA", "c1");
  assert.deepEqual(await f.bridge.switch("orgA", "c1", { entityId: "switch.lamp", on: true }), { status: "connected" });
  await f.bridge.switch("orgA", "c1", { entityId: "switch.lamp", on: false });
  await assert.rejects(f.bridge.switch("orgA", "c1", { entityId: "switch.foreign", on: true }));
  await assert.rejects(f.bridge.switch("orgA", "c1", { entityId: "sensor.mine", on: true }));
  await assert.rejects(f.bridge.switch("orgA", "c1", { entityId: "switch.lamp", on: "yes" }));
  assert.deepEqual(services, [["orgA", "switch", "turn_on", "switch.lamp"], ["orgA", "switch", "turn_off", "switch.lamp"]]);
});
