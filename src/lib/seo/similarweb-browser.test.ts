import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type * as BrowserService from "./similarweb-browser.server";

const requireCjs = Module.createRequire(import.meta.url);
function fixture(authenticated: boolean, failLaunch = false) {
  const saved: Record<string, unknown>[] = [];
  let browserClosed = 0; let proxyClosed = 0;
  const page = {
    goto: async () => {}, url: () => "https://pro.similarweb.com/",
    getByText: () => ({ first: () => ({ waitFor: async () => {}, isVisible: async () => authenticated }) }),
    evaluate: async () => authenticated, isClosed: () => false, setDefaultTimeout: () => {},
  };
  const context = {
    addCookies: async () => {}, route: async () => {}, on: () => {}, newPage: async () => page,
    storageState: async () => ({ cookies: [{ name: "session", value: "private", domain: ".similarweb.com" }, { name: "other", value: "private", domain: ".google.com" }], origins: [] }),
    pages: () => [page],
  };
  const browser = { newContext: async () => context, close: async () => { browserClosed++; } };
  const mocks: Record<string, unknown> = {
    playwright: { chromium: { launch: async () => { if (failLaunch) throw new Error("proxy://secret"); return browser; } } },
    "@/lib/integration-crypto": { isIntegrationCryptoConfigured: () => true },
    "./similarweb-browser-proxy.server": { createSimilarwebBrowserProxy: async () => ({ proxy: undefined, close: async () => { proxyClosed++; } }) },
    "./similarweb-client.server": {
      loadSimilarwebLocalSession: () => [], loadSimilarwebBrowserState: () => ({ cookies: [], origins: [] }),
      resolveSimilarwebProxyUrl: () => undefined,
      saveSimilarwebConnection: (input: Record<string, unknown>) => { saved.push(input); return { browserVerifiedAt: input.browserVerifiedAt }; },
    },
  };
  const internals = Module as unknown as { _load: (name: string, parent: NodeModule | null, isMain: boolean) => unknown; _cache: Record<string, NodeModule> };
  const file = requireCjs.resolve("./similarweb-browser.server.ts");
  const previous = internals._load;
  delete internals._cache[file];
  internals._load = function (name, parent, isMain) { return Object.hasOwn(mocks, name) ? mocks[name] : previous.call(this, name, parent, isMain); };
  let api: typeof BrowserService;
  try { api = requireCjs(file); } finally { internals._load = previous; delete internals._cache[file]; }
  return { api, saved, closed: () => ({ browserClosed, proxyClosed }) };
}

test("confirmed account connects in one action, saves only provider cookies and closes resources", async () => {
  const f = fixture(true);
  const result = await f.api.startSimilarwebLogin("root");
  assert.equal(result.connected, true);
  assert.equal(f.saved.length, 1);
  assert.equal((f.saved[0].cookies as unknown[]).length, 1);
  assert.ok(f.saved[0].browserVerifiedAt);
  assert.deepEqual(f.closed(), { browserClosed: 1, proxyClosed: 1 });
  assert.doesNotMatch(JSON.stringify(result), /private|session/);
});

test("unconfirmed account stays interactive, refuses another owner, and cancel preserves stored credentials", async () => {
  const f = fixture(false);
  const result = await f.api.startSimilarwebLogin("root");
  assert.equal(result.connected, false);
  assert.match(result.id!, /^[a-f0-9]{48}$/);
  assert.throws(() => f.api.withSimilarwebLogin(result.id!, "another", async () => null), /Окно входа закрыто/);
  await f.api.closeSimilarwebLogin(result.id!, "another");
  assert.equal(f.closed().browserClosed, 0);
  await assert.rejects(f.api.finishSimilarwebLogin(result.id!, "root"), /Войдите в аккаунт/);
  assert.equal(f.saved.length, 0);
  await f.api.closeSimilarwebLogin(result.id!, "root");
  assert.deepEqual(f.closed(), { browserClosed: 1, proxyClosed: 1 });
});

test("browser startup failure closes the proxy and hides underlying credentials", async () => {
  const f = fixture(false, true);
  await assert.rejects(f.api.startSimilarwebLogin("root"), error => {
    assert.match((error as Error).message, /Не удалось открыть Similarweb/);
    assert.doesNotMatch((error as Error).message, /secret/); return true;
  });
  assert.equal(f.closed().proxyClosed, 1);
  assert.equal(f.saved.length, 0);
});

function routeFixture(isRoot: boolean) {
  const calls: string[] = [];
  const mockService = {
    SimilarwebLoginError: class extends Error {},
    startSimilarwebLogin: async (owner: string) => { calls.push(owner); return { connected: true }; },
    withSimilarwebLogin: async () => { throw new Error("sensitive-input"); },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/auth-helpers": { requireRoot: async () => ({ user: { id: "root-owner", isRoot } }) },
    "next/navigation": { notFound: () => { throw new Error("NOT_FOUND"); } },
    "@/lib/seo/similarweb-browser.server": mockService,
  };
  const internals = Module as unknown as { _load: (name: string, parent: NodeModule | null, isMain: boolean) => unknown; _cache: Record<string, NodeModule> };
  const file = requireCjs.resolve("../../app/api/root/gogetlinks/similarweb/connect/route.ts");
  const previous = internals._load;
  delete internals._cache[file];
  internals._load = function (name, parent, isMain) { return Object.hasOwn(mocks, name) ? mocks[name] : previous.call(this, name, parent, isMain); };
  try { return { route: requireCjs(file) as typeof import("../../app/api/root/gogetlinks/similarweb/connect/route"), calls }; }
  finally { internals._load = previous; delete internals._cache[file]; }
}

test("ROOT connection route rejects delegated panel users and cross-origin writes", async () => {
  const { NextRequest } = await import("next/server");
  const req = (origin: string, body = '{"action":"start"}') => new NextRequest("https://wesetup.ru/api/root/gogetlinks/similarweb/connect", { method: "POST", headers: { host: "wesetup.ru", origin, "content-type": "application/json" }, body });
  const delegated = routeFixture(false);
  await assert.rejects(delegated.route.POST(req("https://wesetup.ru")), /NOT_FOUND/);
  assert.deepEqual(delegated.calls, []);
  const root = routeFixture(true);
  assert.equal((await root.route.POST(req("https://evil.test"))).status, 403);
  assert.equal((await root.route.POST(req("broken origin"))).status, 403);
  assert.deepEqual(root.calls, []);
  assert.equal((await root.route.POST(req("https://wesetup.ru"))).status, 200);
  assert.deepEqual(root.calls, ["root-owner"]);
  assert.equal((await root.route.POST(req("https://wesetup.ru", '{"action":"click","id":"' + 'a'.repeat(48) + '","x":9999,"y":0}'))).status, 400);
});

test("browser input errors never return entered values to the caller", async () => {
  const { NextRequest } = await import("next/server");
  const { route } = routeFixture(true);
  const response = await route.POST(new NextRequest("https://wesetup.ru/api/root/gogetlinks/similarweb/connect", {
    method: "POST", headers: { host: "wesetup.ru", origin: "https://wesetup.ru" },
    body: JSON.stringify({ action: "text", id: "a".repeat(48), text: "sensitive-input" }),
  }));
  assert.equal(response.status, 400);
  assert.doesNotMatch(await response.text(), /sensitive-input/);
});
