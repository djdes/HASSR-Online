/** Private coordinator for real, organization-isolated Home Assistant instances.
 * No provider registration or Smart Life password is embedded in this service.
 */
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ID = /^(?!__proto__$|constructor$|prototype$)[A-Za-z0-9_-]{1,100}$/;
const QR = /^tuyaSmart--qrLogin\?token=[A-Za-z0-9._~%+=/-]{8,2048}$/;
const TTL = 180_000;
const STALE_RELOAD_MS = 20 * 60_000;
const CLIENT = "http://127.0.0.1";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function bridgeToken(env) {
  if (env.SMARTLIFE_BRIDGE_TOKEN?.length >= 32) return env.SMARTLIFE_BRIDGE_TOKEN;
  const secret = env.INTEGRATION_KEY_SECRET || env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 16) throw Error("Missing bridge authentication configuration");
  return crypto.createHmac("sha256", secret).update("wesetup-smartlife-bridge-v1").digest("hex");
}

export function authorized(header, token) {
  if (!header?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header?.replace(/^Bearer /, "") || "");
  const expected = Buffer.from(token);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

export function qrFromFlow(flow) {
  const payload = flow.data_schema?.find((field) => field.name === "QR")?.selector?.qr_code?.data;
  if (flow.type !== "form" || flow.step_id !== "scan" || !QR.test(payload || "")) throw Error("Unexpected QR flow");
  return payload;
}

export function temperatureDevices(registry, states, entryId) {
  const allowed = new Map(registry.filter((entity) => entity.config_entry_id === entryId && !entity.disabled_by)
    .map((entity) => [entity.entity_id, entity]));
  return states.filter((state) => allowed.has(state.entity_id) && /^sensor\.[a-z0-9_]+$/.test(state.entity_id) &&
    state.attributes?.device_class === "temperature").map((state) => ({
      entityId: state.entity_id,
      name: String(allowed.get(state.entity_id).name || state.attributes.friendly_name || state.entity_id).slice(0, 512),
      state: String(state.state).slice(0, 128),
      unit: String(state.attributes.unit_of_measurement || "").slice(0, 16),
      timestamp: String(state.last_reported || state.last_updated || "").slice(0, 64),
    }));
}

/** Smart plugs (e.g. a germicidal lamp socket) exposed by the same Tuya entry. */
export function switchDevices(registry, states, entryId) {
  const allowed = new Map(registry.filter((entity) => entity.config_entry_id === entryId && !entity.disabled_by)
    .map((entity) => [entity.entity_id, entity]));
  return states.filter((state) => allowed.has(state.entity_id) && /^switch\.[a-z0-9_]+$/.test(state.entity_id))
    .map((state) => ({
      entityId: state.entity_id,
      name: String(allowed.get(state.entity_id).name || state.attributes?.friendly_name || state.entity_id).slice(0, 512),
      state: ["on", "off"].includes(state.state) ? state.state : "unavailable",
      timestamp: String(state.last_changed || state.last_updated || "").slice(0, 64),
    }));
}

/** Injectable HA adapter keeps protocol isolation tests independent of real devices. */
export class Bridge {
  constructor({ root, python, adapter, now = Date.now }) {
    this.root = path.resolve(root);
    this.python = python;
    this.now = now;
    this.organizations = new Map();
    this.loading = new Map();
    this.saves = new Map();
    this.locks = new Map();
    this.adapter = adapter || new HomeAssistant(this);
  }
  orgPath(orgId) {
    if (!ID.test(orgId)) throw Error("Invalid tenant");
    return path.join(this.root, orgId);
  }
  async load(orgId) {
    const directory = this.orgPath(orgId);
    if (this.organizations.has(orgId)) return this.organizations.get(orgId);
    if (this.loading.has(orgId)) return this.loading.get(orgId);
    const loading = (async () => {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.chmod(directory, 0o700);
    let data;
    try { data = JSON.parse(await fs.readFile(path.join(directory, "bridge.json"), "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw Error("Cannot read tenant state"); }
    data ||= { connections: {} };
    const org = { id: orgId, directory, data };
    this.organizations.set(orgId, org);
    return org;
    })();
    this.loading.set(orgId, loading);
    try { return await loading; } finally { this.loading.delete(orgId); }
  }
  async save(org) {
    const previous = this.saves.get(org.id) || Promise.resolve();
    const saving = previous.catch(() => {}).then(async () => {
    const target = path.join(org.directory, "bridge.json");
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(org.data), { mode: 0o600 });
    await fs.rename(temporary, target);
    });
    this.saves.set(org.id, saving);
    try { await saving; } finally { if (this.saves.get(org.id) === saving) this.saves.delete(org.id); }
  }
  async serial(orgId, fn) {
    const previous = this.locks.get(orgId) || Promise.resolve();
    const current = previous.catch(() => {}).then(fn);
    this.locks.set(orgId, current);
    try { return await current; }
    finally { if (this.locks.get(orgId) === current) this.locks.delete(orgId); }
  }
  publicState(connection) {
    if (!connection) return { status: "disconnected" };
    if (connection.status === "qr" && connection.expires <= this.now()) return { status: "expired" };
    return {
      status: connection.status,
      ...(connection.status === "qr" ? { qrPayload: connection.qr, expiresAt: new Date(connection.expires).toISOString() } : {}),
    };
  }
  async start(orgId, connectionId, userCode) {
    if (!ID.test(connectionId) || !/^[A-Za-z0-9]{4,80}$/.test(userCode || "")) throw Error("Invalid request");
    const org = await this.load(orgId);
    const current = org.data.connections[connectionId];
    if (current && ["preparing", "connected", "reauth"].includes(current.status)) return this.publicState(current);
    const job = { status: "preparing" };
    org.data.connections[connectionId] = job;
    await this.save(org);
    // Provisioning can take minutes on first use; web requests remain short.
    void this.serial(orgId, async () => {
      if (org.data.connections[connectionId] !== job) return;
      try {
        await this.adapter.ensure(org);
        if (current?.flowId) await this.adapter.removeFlow(org, current.flowId).catch(() => {});
        const flow = await this.adapter.start(org, userCode);
        if (flow.type === "form" && flow.step_id === "user" && flow.errors?.base) {
          job.status = "invalid_code";
          job.flowId = flow.flow_id;
          await this.save(org);
          return;
        }
        if (org.data.connections[connectionId] !== job) {
          await this.adapter.removeFlow(org, flow.flow_id).catch(() => {});
          return;
        }
        Object.assign(job, { status: "qr", flowId: flow.flow_id, qr: qrFromFlow(flow), expires: this.now() + TTL });
      } catch { job.status = "unavailable"; }
      await this.save(org);
    }).catch(() => {});
    return { status: "preparing" };
  }
  async status(orgId, connectionId) {
    if (!ID.test(connectionId)) throw Error("Invalid connection");
    const org = await this.load(orgId);
    const connection = org.data.connections[connectionId];
    if (connection?.status === "connected") {
      try {
        await this.adapter.ensure(org);
        const entries = await this.adapter.entries(org);
        const entry = entries.find((item) => item.entry_id === connection.entryId && item.domain === "tuya");
        const reauth = this.adapter.reauth ? await this.adapter.reauth(org, connection.entryId) : false;
        if (!entry || reauth) {
          connection.status = "reauth";
          await this.save(org);
        } else if (["setup_in_progress", "migration_in_progress"].includes(entry.state)) return { status: "preparing" };
        else if (entry.state !== "loaded") return { status: "unavailable" };
      } catch { return { status: "unavailable" }; }
    }
    return this.publicState(connection);
  }
  async confirm(orgId, connectionId) {
    if (!ID.test(connectionId)) throw Error("Invalid connection");
    return this.serial(orgId, async () => {
      const org = await this.load(orgId);
      const connection = org.data.connections[connectionId];
      if (!connection || this.publicState(connection).status === "expired") return { status: "expired" };
      if (connection.status === "connected") return { status: "connected" };
      if (connection.status !== "qr") return this.publicState(connection);
      await this.adapter.ensure(org);
      // A failed HA scan confirmation renews its QR. Never submit automatically on polling.
      const result = await this.adapter.confirm(org, connection.flowId);
      if (result.type === "create_entry" && result.result?.entry_id) {
        connection.status = "connected";
        connection.entryId = result.result.entry_id;
        delete connection.qr; delete connection.flowId; delete connection.expires;
      } else {
        connection.qr = qrFromFlow(result);
        connection.expires = this.now() + TTL;
      }
      await this.save(org);
      return this.publicState(connection);
    });
  }
  async devices(orgId, connectionId) {
    if (!ID.test(connectionId)) throw Error("Invalid connection");
    const org = await this.load(orgId);
    const connection = org.data.connections[connectionId];
    const state = await this.status(orgId, connectionId);
    if (state.status !== "connected" || !connection?.entryId) return { ...state, devices: [], switches: [] };
    const [registry, states] = await Promise.all([this.adapter.registry(org), this.adapter.states(org)]);
    const devices = temperatureDevices(registry, states, connection.entryId);
    this.reloadIfStale(org, connection.entryId, devices);
    return { status: "connected", devices, switches: switchDevices(registry, states, connection.entryId) };
  }
  /** Turns one plug of this connection on/off; foreign entities are rejected. */
  async switch(orgId, connectionId, input) {
    if (!ID.test(connectionId)) throw Error("Invalid connection");
    const entityId = String(input?.entityId || "");
    if (!/^switch\.[a-z0-9_]{1,200}$/.test(entityId) || typeof input?.on !== "boolean") throw Error("Invalid switch");
    const org = await this.load(orgId);
    const connection = org.data.connections[connectionId];
    if (connection?.status !== "connected" || !connection.entryId) return { status: connection ? this.publicState(connection).status : "disconnected" };
    await this.adapter.ensure(org);
    const registry = await this.adapter.registry(org);
    if (!registry.some((entity) => entity.entity_id === entityId && entity.config_entry_id === connection.entryId && !entity.disabled_by)) throw Error("Foreign switch");
    await this.adapter.service(org, "switch", input.on ? "turn_on" : "turn_off", { entity_id: entityId });
    return { status: "connected" };
  }
  /**
   * Tuya push in HA can silently stall (seen after a bridge restart: the entry
   * stays "loaded" but no updates arrive). When no sensor has reported for a
   * while, reload the entry — throttled, fire-and-forget.
   */
  reloadIfStale(org, entryId, devices) {
    if (!this.adapter.reload || devices.length === 0) return;
    const newest = Math.max(...devices.map((d) => Date.parse(d.timestamp) || 0));
    const key = `${org.id}:${entryId}`;
    this.lastReload ||= new Map();
    if (this.now() - newest < STALE_RELOAD_MS || this.now() - (this.lastReload.get(key) || 0) < STALE_RELOAD_MS) return;
    this.lastReload.set(key, this.now());
    void this.serial(org.id, () => this.adapter.reload(org, entryId)).catch(() => {});
  }
  async disconnect(orgId, connectionId) {
    if (!ID.test(connectionId)) throw Error("Invalid connection");
    return this.serial(orgId, async () => {
      const org = await this.load(orgId);
      const connection = org.data.connections[connectionId];
      if (!connection || connection.status === "disconnected") return { status: "disconnected" };
      await this.adapter.ensure(org);
      if (connection.entryId) await this.adapter.removeEntry(org, connection.entryId);
      if (connection.flowId) await this.adapter.removeFlow(org, connection.flowId).catch(() => {});
      org.data.connections[connectionId] = { status: "disconnected" };
      await this.save(org);
      return { status: "disconnected" };
    });
  }
  async restore() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const item of await fs.readdir(this.root, { withFileTypes: true })) {
      if (!item.isDirectory() || !ID.test(item.name)) continue;
      const org = await this.load(item.name);
      let changed = false;
      for (const connection of Object.values(org.data.connections)) {
        if (["preparing", "qr"].includes(connection.status)) {
          connection.status = "expired"; delete connection.qr; changed = true;
        }
      }
      if (changed) await this.save(org);
      if (Object.values(org.data.connections).some((connection) => connection.status === "connected")) {
        void this.serial(org.id, () => this.adapter.ensure(org)).catch(() => {});
      }
    }
  }
}

class HomeAssistant {
  constructor(bridge) { this.bridge = bridge; this.starts = new Map(); this.children = new Map(); this.startQueue = Promise.resolve(); }
  async ensure(org) {
    if (this.stopping) throw Error("Coordinator stopping");
    if (org.accessToken && org.tokenExpires > Date.now() + 30_000) return;
    if (this.starts.has(org.id)) return this.starts.get(org.id);
    // Cold starts are resource-heavy; never fork all tenant runtimes at once.
    const starting = this.startQueue.catch(() => {}).then(() => this.provision(org));
    this.startQueue = starting;
    this.starts.set(org.id, starting);
    try { await starting; } finally { this.starts.delete(org.id); }
  }
  async provision(org) {
    if (org.accessToken && org.tokenExpires > Date.now() + 30_000) return;
    if (!org.data.port) {
      const port = await new Promise((resolve, reject) => {
        const server = net.createServer(); server.on("error", reject);
        server.listen(0, "127.0.0.1", () => { const p = server.address().port; server.close(() => resolve(p)); });
      });
      org.data.port = port;
      await this.bridge.save(org);
    }
    const config = path.join(org.directory, "ha");
    await fs.mkdir(config, { recursive: true, mode: 0o700 });
    const base = `http://127.0.0.1:${org.data.port}`;
    const running = await fetch(`${base}/api/onboarding`, { signal: AbortSignal.timeout(1500) }).then(() => true).catch(() => false);
    if (!running && !this.children.has(org.id)) {
      const max = Number(process.env.SMARTLIFE_MAX_ACTIVE_TENANTS || 64);
      if (this.children.size >= max) throw Error("Runtime capacity reached");
      await fs.writeFile(path.join(config, "configuration.yaml"), [
        "homeassistant:", "  name: WeSetup", "  time_zone: UTC", "  country: RU",
        "api:", "config:", "websocket_api:", "onboarding:",
        // A recorder avoids losing the provider state on a restart.
        "recorder:", "  purge_keep_days: 2", "logger:", "  default: error", "",
      ].join("\n"), { mode: 0o600 });
      if (this.stopping) throw Error("Coordinator stopping");
      const child = spawn(this.bridge.python, [fileURLToPath(new URL("./smartlife-runtime.py", import.meta.url)), "--config", config, "--log-file", path.join(config, "home-assistant.log")], {
        stdio: "ignore", env: { ...process.env, WESETUP_SMARTLIFE_PORT: String(org.data.port), PYTHONUNBUFFERED: "1", PATH: `${path.dirname(this.bridge.python)}${path.delimiter}${process.env.PATH || ""}` },
      });
      this.children.set(org.id, child);
      child.once("exit", () => { this.children.delete(org.id); delete org.accessToken; });
      child.once("error", () => { this.children.delete(org.id); delete org.accessToken; });
    }
    let onboarding;
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        const r = await fetch(`${base}/api/onboarding`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) { onboarding = await r.json(); break; }
        if (r.status === 404 && org.data.refreshToken) { onboarding = []; break; }
      } catch { /* Wait for this tenant's private process only. */ }
      await sleep(1000);
    }
    if (!onboarding) throw Error("Home Assistant did not start");
    const userDone = onboarding.find((step) => step.step === "user")?.done;
    if (!org.data.refreshToken && !userDone) {
      // Persist the private bootstrap credential before creating the HA owner,
      // so a process crash between onboarding and token exchange is recoverable.
      org.data.ownerPassword ||= crypto.randomBytes(40).toString("base64url");
      await this.bridge.save(org);
      const r = await this.request(org, "/api/onboarding/users", "POST", {
        client_id: CLIENT, name: "WeSetup connector", username: "wesetup",
        password: org.data.ownerPassword, language: "en",
      }, false);
      const tokens = await this.token(org, { grant_type: "authorization_code", code: r.auth_code, client_id: CLIENT });
      org.data.refreshToken = tokens.refresh_token;
      org.accessToken = tokens.access_token;
      org.tokenExpires = Date.now() + tokens.expires_in * 1000;
      await this.bridge.save(org);
    } else {
      let tokens;
      try {
        if (!org.data.refreshToken) throw Error("Missing refresh token");
        tokens = await this.token(org, { grant_type: "refresh_token", refresh_token: org.data.refreshToken, client_id: CLIENT });
      } catch {
        if (!org.data.ownerPassword) throw Error("Private HA authorization missing");
        const flow = await this.request(org, "/auth/login_flow", "POST", {
          client_id: CLIENT, redirect_uri: CLIENT + "/", handler: ["homeassistant", null],
        }, false);
        const login = await this.request(org, `/auth/login_flow/${encodeURIComponent(flow.flow_id)}`, "POST", {
          client_id: CLIENT, username: "wesetup", password: org.data.ownerPassword,
        }, false);
        if (login.type !== "create_entry" || !login.result) throw Error("Private HA recovery failed");
        tokens = await this.token(org, { grant_type: "authorization_code", code: login.result, client_id: CLIENT });
        org.data.refreshToken = tokens.refresh_token;
        await this.bridge.save(org);
      }
      org.accessToken = tokens.access_token;
      org.tokenExpires = Date.now() + tokens.expires_in * 1000;
    }
  }
  async token(org, data) {
    const r = await fetch(`http://127.0.0.1:${org.data.port}/auth/token`, {
      method: "POST", body: new URLSearchParams(data), signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (!r.ok) throw Error("HA authorization failed");
    return r.json();
  }
  async reload(org, entryId) {
    await this.ensure(org);
    return this.request(org, `/api/config/config_entries/entry/${encodeURIComponent(entryId)}/reload`, "POST", {});
  }
  async request(org, url, method = "GET", body, authenticated = true) {
    const r = await fetch(`http://127.0.0.1:${org.data.port}${url}`, {
      method, headers: { "Content-Type": "application/json", ...(authenticated ? { Authorization: `Bearer ${org.accessToken}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000), redirect: "error",
    });
    if (!r.ok) throw Error(`HA operation failed (${r.status})`);
    return r.json();
  }
  async start(org, userCode) {
    const flow = await this.request(org, "/api/config/config_entries/flow", "POST", { handler: "tuya", show_advanced_options: false });
    return this.request(org, `/api/config/config_entries/flow/${encodeURIComponent(flow.flow_id)}`, "POST", { user_code: userCode });
  }
  confirm(org, flowId) { return this.request(org, `/api/config/config_entries/flow/${encodeURIComponent(flowId)}`, "POST", {}); }
  removeFlow(org, flowId) { return this.request(org, `/api/config/config_entries/flow/${encodeURIComponent(flowId)}`, "DELETE"); }
  entries(org) { return this.request(org, "/api/config/config_entries/entry?domain=tuya"); }
  service(org, domain, service, data) { return this.request(org, `/api/services/${domain}/${service}`, "POST", data); }
  async reauth(org, entryId) {
    const flows = await this.websocket(org, "config_entries/flow/progress");
    return flows.some((flow) => flow.context?.source === "reauth" && flow.context?.entry_id === entryId);
  }
  states(org) { return this.request(org, "/api/states"); }
  removeEntry(org, entryId) { return this.request(org, `/api/config/config_entries/entry/${encodeURIComponent(entryId)}`, "DELETE"); }
  registry(org) {
    return this.websocket(org, "config/entity_registry/list");
  }
  websocket(org, command) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${org.data.port}/api/websocket`);
      const timer = setTimeout(() => { socket.close(); reject(Error("HA registry timeout")); }, 15_000);
      const finish = (error, value) => { clearTimeout(timer); socket.close(); error ? reject(error) : resolve(value); };
      socket.addEventListener("error", () => finish(Error("HA registry unavailable")));
      socket.addEventListener("message", (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === "auth_required") socket.send(JSON.stringify({ type: "auth", access_token: org.accessToken }));
          else if (message.type === "auth_ok") socket.send(JSON.stringify({ id: 1, type: command }));
          else if (message.type === "auth_invalid") finish(Error("HA registry unauthorized"));
          else if (message.id === 1) message.success ? finish(null, message.result) : finish(Error("HA registry failed"));
        } catch { finish(Error("Invalid HA response")); }
      });
    });
  }
  async stop() {
    this.stopping = true;
    await Promise.all([...this.children.values()].map((child) => new Promise((resolve) => {
      if (child.exitCode !== null) { resolve(); return; }
      const deadline = setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 7000);
      deadline.unref();
      child.once("exit", () => { clearTimeout(deadline); resolve(); });
      child.kill("SIGTERM");
    })));
  }
}

export function createBridgeServer(bridge, token) {
  return http.createServer(async (req, res) => {
    const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); };
    if (!authorized(req.headers.authorization, token)) return reply(401, { status: "unavailable" });
    if (req.url === "/health" && req.method === "GET") return reply(200, { ok: true });
    const match = /^\/orgs\/([A-Za-z0-9_-]{1,100})\/connections\/([A-Za-z0-9_-]{1,100})\/(start|status|confirm|devices|switch|disconnect)$/.exec(req.url || "");
    if (!match) return reply(404, { status: "unavailable" });
    const [, orgId, connectionId, operation] = match;
    if (req.method !== (["status", "devices"].includes(operation) ? "GET" : "POST")) return reply(405, { status: "unavailable" });
    try {
      let length = 0, body = "";
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 4096) return reply(413, { status: "unavailable" });
        body += chunk;
      }
      const input = body ? JSON.parse(body) : {};
      const result = await bridge[operation](orgId, connectionId, operation === "switch" ? input : input.userCode);
      reply(200, result);
    } catch { reply(503, { status: "unavailable" }); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.umask(0o077);
  const { config } = await import("dotenv"); config({ quiet: true });
  const root = path.resolve(process.env.SMARTLIFE_STATE_DIR || path.join(os.homedir(), ".local/share/wesetup-smartlife/tenants"));
  const python = process.env.SMARTLIFE_PYTHON || path.join(os.homedir(), ".local/share/wesetup-smartlife/venv/bin/python");
  const bridge = new Bridge({ root, python });
  await bridge.restore();
  const server = createBridgeServer(bridge, bridgeToken(process.env));
  server.listen(Number(process.env.SMARTLIFE_BRIDGE_PORT || 8130), "127.0.0.1");
  let pulling = false;
  const pull = async () => {
    if (pulling || !process.env.CRON_SECRET) return;
    pulling = true;
    try {
      await fetch("http://127.0.0.1:3002/api/cron/smartlife-pull", {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
        signal: AbortSignal.timeout(120_000), redirect: "error",
      });
    } catch { /* The next tick retries. Provider readings keep their original timestamps. */ }
    finally { pulling = false; }
  };
  const ticker = setInterval(() => { void pull(); }, 60_000);
  const stop = async () => {
    clearInterval(ticker);
    server.close();
    await bridge.adapter.stop();
    process.exit(0);
  };
  server.once("close", () => clearInterval(ticker));
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
}
