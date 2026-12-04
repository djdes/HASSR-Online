/** Run on an ephemeral Linux runner, without provider keys or physical devices. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Bridge } from "./smartlife-bridge.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "wesetup-ha-smoke-"));
const python = path.join(process.env.SMARTLIFE_RUNTIME_DIR, "venv/bin/python");
let bridge = new Bridge({ root, python });
try {
  const first = await bridge.load("smoke-company-a");
  const second = await bridge.load("smoke-company-b");
  await bridge.adapter.ensure(first);
  await bridge.adapter.ensure(second);
  assert.notEqual(first.data.port, second.data.port);
  assert.ok(first.data.refreshToken && second.data.refreshToken);
  assert.notEqual(first.data.refreshToken, second.data.refreshToken);
  const firstOwnerToken = first.data.refreshToken;
  for (const [own, foreign] of [[first, second], [second, first]]) {
    const url = `http://127.0.0.1:${own.data.port}/api/states`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${foreign.accessToken}` } })).status, 401);
    const http = await bridge.adapter.websocket(own, "http/config");
    assert.equal(http.active_config_type, "stable");
    assert.deepEqual(http.stable.server_host, ["127.0.0.1"]);
    assert.equal(http.stable.server_port, own.data.port);
    assert.equal(http.pending, null);
    assert.equal(http.revert_at, null, "private address must never auto-revert after five minutes");
    const flow = await bridge.adapter.request(own, "/api/config/config_entries/flow", "POST", { handler: "tuya", show_advanced_options: false });
    assert.equal(flow.type, "form"); assert.equal(flow.step_id, "user");
    assert.ok(flow.data_schema.some((field) => field.name === "user_code"));
    assert.ok(Array.isArray(await bridge.adapter.registry(own)));
    assert.ok(Array.isArray(await bridge.adapter.entries(own)));
    assert.equal(await bridge.adapter.reauth(own, "no-such-entry"), false);
    await bridge.adapter.removeFlow(own, flow.flow_id);
  }
  await bridge.adapter.stop();
  // Reproduce an existing tenant whose unconfirmed YAML migration reverted.
  const httpFile = path.join(first.directory, "ha/.storage/http");
  const stale = JSON.parse(await fs.readFile(httpFile, "utf8"));
  stale.data.stable.server_host = ["0.0.0.0"];
  stale.data.stable.server_port = 8123;
  stale.data.pending = null;
  await fs.writeFile(httpFile, JSON.stringify(stale), { mode: 0o600 });
  // Persisted HA owners and refresh tokens must survive coordinator/HA restarts.
  bridge = new Bridge({ root, python });
  const restored = await bridge.load("smoke-company-a");
  await bridge.adapter.ensure(restored);
  assert.equal(restored.data.refreshToken, firstOwnerToken);
  const http = await bridge.adapter.websocket(restored, "http/config");
  assert.deepEqual(http.stable.server_host, ["127.0.0.1"]);
  assert.equal(http.stable.server_port, restored.data.port);
  assert.equal(http.pending, null);
  assert.equal(http.revert_at, null);
  assert.ok(Array.isArray(await bridge.adapter.registry(restored)));
  console.log(JSON.stringify({ runtime: "PASS", isolatedCompanies: 2, unauthorizedReadsRejected: true, foreignOwnerTokenRejected: true, realTuyaFlow: "user_code", restart: "PASS", stablePrivateHttp: "PASS", revertedHttpRecovered: "PASS", ownerTokenPreserved: true, providerAuthorization: "NOT_ATTEMPTED" }));
} finally {
  await bridge.adapter.stop();
  assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith("wesetup-ha-smoke-"));
  await fs.rm(root, { recursive: true, force: true });
}
