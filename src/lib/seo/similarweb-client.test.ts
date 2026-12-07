import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import Module from "node:module";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { parseSite } from "api-anything";
import { isPublicSeoTargetAllowed } from "@/lib/seo/gogetlinks-planner";
import {
  buildCompetitorBenchmarkReport,
  buildCompetitorSnapshotFromSerpAndSite,
  decodeSimilarwebClustersPayload,
  encodeSimilarwebClustersPayload,
  mapSimilarwebPhraseToWesetupUrl,
  parseSimilarwebApiPayload,
  parseSimilarwebCookieInput,
  hasSimilarwebProSession,
  migrateLegacySimilarwebCookies,
  toCanonicalPublicWesetupPath,
} from "@/lib/seo/similarweb-client";
import {
  callSimilarwebRead,
  fetchSimilarwebSnapshotViaApiAnything,
  getSimilarwebConnectionStatus,
  initSimilarwebApiAnythingHome,
  saveSimilarwebConnection,
  SimilarwebAuthError,
  SimilarwebCallError,
  resolveSimilarwebProxyUrl,
  loadSimilarwebBrowserState,
  recordSimilarwebSyncOutcome,
} from "@/lib/seo/similarweb-client.server";

const requireCjs = Module.createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../../..");

test("browser state stays encrypted, survives sync, and resets when cookies are replaced manually", () => {
  const home = mkdtempSync(join(tmpdir(), "sw-browser-state-"));
  const previousHome = process.env.API_ANYTHING_HOME;
  const previousSecret = process.env.INTEGRATION_KEY_SECRET;
  process.env.API_ANYTHING_HOME = home;
  process.env.INTEGRATION_KEY_SECRET = "browser-state-fixture-secret";
  const browserState = { origins: [{ origin: "https://pro.similarweb.com", localStorage: [{ name: "fixture", value: "private-browser-state" }] }] };
  try {
    saveSimilarwebConnection({ cookieInput: "sw_Session=private-cookie", browserState, browserVerifiedAt: "2026-11-28T21:00:00.000Z" });
    assert.doesNotMatch(readFileSync(join(home, "similarweb-credentials.enc"), "utf8"), /private-browser-state|private-cookie/);
    assert.doesNotMatch(JSON.stringify(getSimilarwebConnectionStatus()), /private-browser-state|private-cookie|localStorage/);
    assert.deepEqual(loadSimilarwebBrowserState().origins, browserState.origins);
    recordSimilarwebSyncOutcome({ ok: false, error: "Provider blocked data" });
    assert.deepEqual(loadSimilarwebBrowserState().origins, browserState.origins);
    assert.equal(getSimilarwebConnectionStatus().browserVerifiedAt, "2026-11-28T21:00:00.000Z");
    saveSimilarwebConnection({ cookieInput: "sw_Session=replacement" });
    assert.deepEqual(loadSimilarwebBrowserState().origins, []);
    assert.equal(getSimilarwebConnectionStatus().browserVerifiedAt, null);
  } finally {
    if (previousHome === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = previousHome;
    if (previousSecret === undefined) delete process.env.INTEGRATION_KEY_SECRET; else process.env.INTEGRATION_KEY_SECRET = previousSecret;
    rmSync(home, { recursive: true, force: true });
  }
});

function loadRouteFixture<T>(
  relativeFile: string,
  mocks: Record<string, unknown>,
): T {
  const targetPath = path.join(REPO_ROOT, relativeFile);
  const internalModule = Module as unknown as {
    _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
    _cache: Record<string, NodeModule>;
  };

  const originalLoad = internalModule._load;
  delete internalModule._cache[targetPath];

  internalModule._load = function patchedLoad(request, parent, isMain) {
    if (request in mocks) {
      return mocks[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return requireCjs(targetPath) as T;
  } finally {
    internalModule._load = originalLoad;
  }
}

test("config/api-anything/sites/similarweb.json passes api-anything parseSite validation", () => {
  const specPath = join(
    process.cwd(),
    "config",
    "api-anything",
    "sites",
    "similarweb.json",
  );
  const raw = JSON.parse(readFileSync(specPath, "utf8"));
  const site = parseSite(raw);
  assert.equal(site.name, "similarweb");
  assert.equal(site.displayName, "Similarweb");
  const opNames = site.operations.map((o) => o.name);
  assert.deepEqual(opNames, [
    "getDomainOverview",
    "getWebsiteAnalysis",
    "getProSearchKeywords",
    "getProSearchBrandedSplit",
    "getProTrafficSources",
    "getProPopularPages",
    "getProSubfolders",
    "getProIncomingReferrals",
    "getProSimilarSites",
    "getProAudienceInterests",
  ]);
  for (const op of site.operations) {
    assert.equal(op.readOnly, true);
    assert.equal(op.minTier, 1);
  }
});

test("mapSimilarwebPhraseToWesetupUrl maps search keywords to canonical 200 OK public URLs without 301 slugs or private routes", () => {
  const cases: Array<[string, string]> = [
    ["бракеражный журнал готовой продукции", "/journals-info/finished_product"],
    ["бактерицидный журнал уф ламп", "/journals-info/uv_lamp_runtime"],
    ["журнал проведения генеральных уборок", "/journals-info/general_cleaning"],
    ["гигиенический журнал здоровья сотрудников", "/journals-info/health_check"],
    ["журнал входного контроля сырья", "/journals-info/incoming_control"],
    ["журнал учета температуры и влажности", "/journals-info/climate_control"],
    ["температурный лист холодильника", "/journals-info/cold_equipment_control"],
    ["журнал учета фритюрных жиров", "/journals-info/fryer_oil"],
    ["санпин 2.3/2.4.4282-26 для общепита", "/sanpin-2-3-2-4-4282-26"],
    ["хассп журналы и их заполнение", "/journals-info"],
    ["журналы по хассп для пищевого производства", "/calc/journals"],
    ["приказы по хассп для общепита", "/prikazy"],
    ["разработка хассп и ппк под ключ", "/uslugi"],
  ];

  for (const [phrase, expectedUrl] of cases) {
    const mapped = mapSimilarwebPhraseToWesetupUrl(phrase);
    assert.equal(mapped, expectedUrl, `Mismatch for phrase: "${phrase}"`);
    assert.equal(
      isPublicSeoTargetAllowed(mapped),
      true,
      `Mapped URL ${mapped} must be a public SEO target`,
    );
  }

  // Remaps 301-merged slugs and private routes
  assert.equal(
    toCanonicalPublicWesetupPath("/brakerazhnyy-zhurnal"),
    "/journals-info/finished_product",
  );
  assert.equal(
    toCanonicalPublicWesetupPath("/zhurnal-uborki"),
    "/journals-info/cleaning",
  );
  assert.equal(
    toCanonicalPublicWesetupPath("/sanpin"),
    "/sanpin-2-3-2-4-4282-26",
  );
  assert.equal(toCanonicalPublicWesetupPath("/journals"), "/journals-info");
});

test("parseSimilarwebCookieInput parses raw Cookie headers and JSON cookie arrays", () => {
  const fromHeader = parseSimilarwebCookieInput(
    "Cookie: aws-waf-token=tok_123; sw_Session=sess_456; Path=/; Secure; HttpOnly",
  );
  assert.equal(fromHeader.length, 2);
  assert.equal(fromHeader[0].name, "aws-waf-token");
  assert.equal(fromHeader[0].value, "tok_123");
  assert.equal(fromHeader[1].name, "sw_Session");
  assert.equal(fromHeader[1].value, "sess_456");

  const fromJson = parseSimilarwebCookieInput(
    JSON.stringify([
      {
        name: "aws-waf-token",
        value: "json_waf",
        domain: ".similarweb.com",
        path: "/",
      },
      {
        name: ".SGTOKEN",
        value: "sg_999",
        domain: "pro.similarweb.com",
      },
    ]),
  );
  assert.equal(fromJson.length, 2);
  assert.equal(fromJson[0].domain, ".similarweb.com");
  assert.equal(fromJson[1].name, ".SGTOKEN");
});

test("Similarweb cookie imports preserve subdomain scope, host-only cookies, and legacy migration", () => {
  const cookies = parseSimilarwebCookieInput(JSON.stringify([
    { name: ".SGTOKEN.SIMILARWEB.COM", value: "fixture", domain: ".similarweb.com" },
    { name: "host", value: "fixture", domain: "pro.similarweb.com", hostOnly: true },
    { name: "shared", value: "fixture", domain: "similarweb.com", hostOnly: false },
  ]));
  assert.deepEqual(cookies.map((c) => c.domain), [".similarweb.com", "pro.similarweb.com", ".similarweb.com"]);
  assert.equal(parseSimilarwebCookieInput("sw_Session=fixture")[0].domain, ".similarweb.com");
  assert.equal(hasSimilarwebProSession(cookies), true);
  assert.equal(hasSimilarwebProSession(parseSimilarwebCookieInput("aws-waf-token=fixture")), false);
  const migrated = migrateLegacySimilarwebCookies([{ ...cookies[0], domain: "similarweb.com" }, cookies[1]]);
  assert.equal(migrated[0].domain, ".similarweb.com");
  assert.equal(migrated[1].domain, "pro.similarweb.com");
});

test("Similarweb proxy precedence includes the configured Telegram transport", () => {
  assert.equal(resolveSimilarwebProxyUrl({ TELEGRAM_PROXY_URL: "socks5://proxy.test:1080" }), "socks5://proxy.test:1080");
  assert.equal(resolveSimilarwebProxyUrl({ TELEGRAM_PROXY_URL: "socks5://proxy.test:1080", GGL_PROXY_URL: "http://ggl.test:8080" }), "http://ggl.test:8080");
  assert.equal(resolveSimilarwebProxyUrl({ TELEGRAM_PROXY_URL: "socks5://proxy.test:1080", SIMILARWEB_PROXY_URL: " http://sw.test:8080 " }), "http://sw.test:8080");
  assert.equal(resolveSimilarwebProxyUrl({}), undefined);
});

test("an invalid configured Similarweb proxy fails without falling back to direct HTTP", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "wesetup-sw-proxy-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  const prevProxy = process.env.SIMILARWEB_PROXY_URL;
  process.env.API_ANYTHING_HOME = tempHome;
  process.env.SIMILARWEB_PROXY_URL = "not a valid proxy";
  try {
    await assert.rejects(callSimilarwebRead("getDomainOverview", { domain: "haccp-online.ru" }, { minIntervalMs: 0 }), (error) => error instanceof SimilarwebCallError && error.swClass === "proxy");
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = prevHome;
    if (prevProxy === undefined) delete process.env.SIMILARWEB_PROXY_URL; else process.env.SIMILARWEB_PROXY_URL = prevProxy;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("full-name Similarweb Pro cookies are sent to Pro even if the public overview is blocked", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "wesetup-sw-scope-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  const prevSecret = process.env.INTEGRATION_KEY_SECRET;
  process.env.API_ANYTHING_HOME = tempHome;
  process.env.INTEGRATION_KEY_SECRET = "fixture-similarweb-cookie-scope-secret";
  try {
    saveSimilarwebConnection({ cookieInput: JSON.stringify([{ name: ".SGTOKEN.SIMILARWEB.COM", value: "fixture", domain: ".similarweb.com" }]) });
    let authenticated = false;
    const snapshot = await fetchSimilarwebSnapshotViaApiAnything("haccp-online.ru", { minIntervalMs: 0, fetchImpl: async (url, init) => {
      if (String(url).includes("pro.similarweb.com")) {
        authenticated = new Headers(init?.headers).get("cookie")?.includes(".SGTOKEN.SIMILARWEB.COM=fixture") ?? false;
        return new Response(JSON.stringify({ Data: [{ SearchTerm: "журнал хассп", TotalShare: 0.1 }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response("Request blocked by CloudFront", { status: 403, headers: { "content-type": "text/html" } });
    } });
    assert.equal(authenticated, true);
    assert.equal(snapshot.clusters[0].phrase, "журнал хассп");
    assert.equal(snapshot.clusters[0].source, "similarweb");
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = prevHome;
    if (prevSecret === undefined) delete process.env.INTEGRATION_KEY_SECRET; else process.env.INTEGRATION_KEY_SECRET = prevSecret;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("parseSimilarwebApiPayload normalizes Engagments, TrafficSources, and TopKeywords ratios into percentages", () => {
  const snapshot = parseSimilarwebApiPayload("https://www.haccp-online.ru/", {
    SiteName: "haccp-online.ru",
    Engagments: {
      Visits: 16450.4,
      BounceRate: 0.3842,
      PagePerVisit: 2.456,
      Month: "11",
      Year: "2026",
    },
    TrafficSources: {
      Search: 0.142,
      "Paid Referrals": 0.256,
    },
    TopKeywords: [
      {
        Name: "бракеражный журнал готовой продукции",
        Share: 0.194,
        Cpc: 1.25,
      },
      {
        Name: "бактерицидный журнал",
        Share: 0.085,
        Cpc: 0,
      },
    ],
  });

  assert.equal(snapshot.domain, "haccp-online.ru");
  assert.equal(snapshot.periodLabel, "Sep–Nov 2026");
  assert.equal(snapshot.visitsMonthly, 16450);
  assert.equal(snapshot.organicSharePct, 14.2);
  assert.equal(snapshot.paidSharePct, 25.6);
  assert.equal(snapshot.bouncePct, 38.42);
  assert.equal(snapshot.pagesPerVisit, 2.46);
  assert.equal(snapshot.clusters.length, 2);
  assert.equal(snapshot.clusters[0].phrase, "бракеражный журнал готовой продукции");
  assert.equal(snapshot.clusters[0].trafficSharePct, 19.4);
  assert.equal(snapshot.clusters[0].channel, "paid");
  assert.equal(
    snapshot.clusters[0].mappedTargetUrl,
    "/journals-info/finished_product",
  );
  assert.equal(snapshot.clusters[1].channel, "organic");
  assert.equal(
    snapshot.clusters[1].mappedTargetUrl,
    "/journals-info/uv_lamp_runtime",
  );
});

test("fetchSimilarwebSnapshotViaApiAnything executes api-anything operations and merges Pro keywords", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "wesetup-sw-test-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  const prevSecret = process.env.INTEGRATION_KEY_SECRET;
  process.env.API_ANYTHING_HOME = tempHome;
  process.env.INTEGRATION_KEY_SECRET = "test-integration-secret-key-32-chars!";

  try {
    initSimilarwebApiAnythingHome();
    const conn = saveSimilarwebConnection({
      cookieInput: "aws-waf-token=waf_ok; sw_Session=pro_ok",
      apiKey: "sw_api_key_test",
    });
    assert.equal(conn.configured, true);
    assert.equal(conn.cookieCount, 2);
    assert.equal(conn.hasApiKey, true);

    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);

      if (url.includes("data.similarweb.com/api/v1/data")) {
        return new Response(
          JSON.stringify({
            SiteName: "haccp-online.ru",
            Engagments: {
              Visits: 19200,
              BounceRate: 0.351,
              PagePerVisit: 3.1,
              Month: "10",
              Year: "2026",
            },
            TrafficSources: {
              "Organic Search": 0.412,
              "Paid Search": 0.189,
            },
            TopKeywords: [
              {
                Name: "санпин для общепита",
                Share: 0.11,
              },
            ],
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.includes("pro.similarweb.com/widgetApi/SearchKeywords")) {
        return new Response(
          JSON.stringify({
            Data: [
              {
                SearchTerm: "бракеражный журнал готовой продукции",
                TotalShare: 0.225,
                Organic: 0.05,
                Paid: 0.95,
              },
            ],
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const snapshot = await fetchSimilarwebSnapshotViaApiAnything(
      "haccp-online.ru",
      {
        fetchImpl: mockFetch,
        minIntervalMs: 0,
      },
    );

    assert.equal(snapshot.domain, "haccp-online.ru");
    assert.equal(snapshot.periodLabel, "Aug–Oct 2026");
    assert.equal(snapshot.visitsMonthly, 19200);
    assert.equal(snapshot.organicSharePct, 41.2);
    assert.equal(snapshot.paidSharePct, 18.9);
    assert.equal(snapshot.clusters.length, 2);
    assert.equal(
      snapshot.clusters[0].phrase,
      "бракеражный журнал готовой продукции",
    );
    assert.equal(snapshot.clusters[0].channel, "paid");
    assert.equal(
      snapshot.clusters[0].mappedTargetUrl,
      "/journals-info/finished_product",
    );
    assert.equal(snapshot.clusters[1].phrase, "санпин для общепита");
    assert.equal(
      snapshot.clusters[1].mappedTargetUrl,
      "/sanpin-2-3-2-4-4282-26",
    );

    // Verify API key was attached and both overview + Pro keywords were called
    assert.equal(requestedUrls.length, 2);
    assert.match(requestedUrls[0], /domain=haccp-online\.ru/);
    assert.match(requestedUrls[0], /api_key=sw_api_key_test/);
    assert.match(requestedUrls[1], /keys=haccp-online\.ru/);

    const afterStatus = getSimilarwebConnectionStatus();
    assert.ok(afterStatus.lastSyncedAt);
    assert.equal(afterStatus.lastError, null);
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME;
    else process.env.API_ANYTHING_HOME = prevHome;
    if (prevSecret === undefined) delete process.env.INTEGRATION_KEY_SECRET;
    else process.env.INTEGRATION_KEY_SECRET = prevSecret;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("callSimilarwebRead classifies CloudFront 403 / AWS WAF 202 as SimilarwebCallError(blocked) and 401 as SimilarwebAuthError", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "wesetup-sw-err-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  process.env.API_ANYTHING_HOME = tempHome;

  try {
    initSimilarwebApiAnythingHome();

    // 1. AWS WAF 202 challenge
    const wafFetch: typeof fetch = async () =>
      new Response(
        "<!DOCTYPE html><html><head><script>window.awsWafCookieDomainList=['.similarweb.com']</script></head><body></body></html>",
        { status: 202, headers: { "content-type": "text/html" } },
      );

    await assert.rejects(
      () =>
        callSimilarwebRead(
          "getDomainOverview",
          { domain: "haccp-online.ru" },
          { fetchImpl: wafFetch, minIntervalMs: 0 },
        ),
      (err: unknown) => {
        assert.ok(err instanceof SimilarwebCallError);
        assert.equal(err.swClass, "blocked");
        assert.match(err.message, /CloudFront|AWS WAF/i);
        return true;
      },
    );

    // 2. HTTP 401 unauthorized
    const authFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      () =>
        callSimilarwebRead(
          "getProSearchKeywords",
          { domain: "haccp-online.ru" },
          { fetchImpl: authFetch, minIntervalMs: 0 },
        ),
      (err: unknown) => {
        assert.ok(err instanceof SimilarwebAuthError);
        return true;
      },
    );
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME;
    else process.env.API_ANYTHING_HOME = prevHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("POST /api/root/gogetlinks/similarweb supports action=sync_domain and action=save_connection via api-anything", async () => {
  const auditEvents: Array<Record<string, unknown>> = [];
  const snapshotStore = new Map<string, Record<string, unknown>>();

  const mockDb = {
    seoCompetitorSnapshot: {
      findMany: async () => [...snapshotStore.values()],
      findUnique: async ({ where }: { where: { domain_periodLabel: { domain: string; periodLabel: string } } }) => snapshotStore.get(`${where.domain_periodLabel.domain}::${where.domain_periodLabel.periodLabel}`) ?? null,
      upsert: async (args: {
        where: { domain_periodLabel: { domain: string; periodLabel: string } };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const key = `${args.where.domain_periodLabel.domain}::${args.where.domain_periodLabel.periodLabel}`;
        const row = {
          id: `snap_${snapshotStore.size + 1}`,
          createdAt: new Date("2026-11-26T06:00:00.000Z"),
          ...args.create,
          ...args.update,
        };
        snapshotStore.set(key, row);
        return row;
      },
    },
    gglOrder: { findMany: async () => [] },
    article: { findMany: async () => [] },
  };

  let savedConnCookieInput: string | null | undefined = null;

  const routeModule = loadRouteFixture<{
    runtime: string;
    dynamic: string;
    maxDuration: number;
    GET: (req: Request) => Promise<Response>;
    POST: (req: Request) => Promise<Response>;
  }>("src/app/api/root/gogetlinks/similarweb/route.ts", {
    "@/lib/auth-helpers": {
      requireRoot: async () => ({
        user: { id: "u_root", name: "Root SEO", email: "root@wesetup.ru", isRoot: true },
      }),
    },
    "@/lib/db": { db: mockDb },
    "@/lib/audit-helper": {
      audit: async (args: Record<string, unknown>) => {
        auditEvents.push(args);
      },
    },
    "@/lib/seo/similarweb-seed": {
      ensureDefaultSimilarwebSnapshots: async () => 0,
    },
    "@/lib/topvisor": {
      isTopvisorConfigured: () => false,
      getPositionsHistory: async () => ({ dates: [], existsDates: [], rows: [] }),
    },
    "@/lib/seo/gogetlinks-planner": requireCjs("./gogetlinks-planner.ts"),
    "@/lib/seo/gogetlinks-article-ai.server": requireCjs("./gogetlinks-article-ai.server.ts"),
    "@/lib/seo/similarweb-client.server": {
      SimilarwebAuthError,
      SimilarwebCallError,
      getSimilarwebConnectionStatus: () => ({
        configured: Boolean(savedConnCookieInput),
        hasCookies: Boolean(savedConnCookieInput),
        hasApiKey: false,
        cookieCount: savedConnCookieInput ? 2 : 0,
        cookieNames: savedConnCookieInput ? ["aws-waf-token", "sw_Session"] : [],
        updatedAt: "2026-11-26T06:00:00.000Z",
        lastSyncedAt: "2026-11-26T06:00:00.000Z",
        lastError: null,
        operations: ["getDomainOverview", "getWebsiteAnalysis", "getProSearchKeywords"],
      }),
      saveSimilarwebConnection: (input: { cookieInput?: string | null }) => {
        savedConnCookieInput = input.cookieInput;
        return {
          configured: true,
          hasCookies: true,
          hasApiKey: false,
          cookieCount: 2,
          cookieNames: ["aws-waf-token", "sw_Session"],
          updatedAt: "2026-11-26T06:00:00.000Z",
          lastSyncedAt: null,
          lastError: null,
          operations: ["getDomainOverview", "getWebsiteAnalysis", "getProSearchKeywords"],
        };
      },
      fetchSimilarwebSnapshotViaApiAnything: async (domain: string) => ({
        domain,
        periodLabel: "Sep–Nov 2026",
        visitsMonthly: 21400,
        organicSharePct: 58.4,
        paidSharePct: 14.2,
        bouncePct: 37.5,
        pagesPerVisit: 2.8,
        clusters: [
          {
            phrase: "бракеражный журнал готовой продукции",
            trafficSharePct: 21.3,
            channel: "organic",
            mappedTargetUrl: "/journals-info/finished_product",
            notes: "Импорт Similarweb (api-anything)",
          },
        ],
      }),
    },
  });

  // 1. Save connection cookies
  const connRes = await routeModule.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/similarweb", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "save_connection",
        cookieInput: "aws-waf-token=abc; sw_Session=def",
      }),
    }),
  );
  assert.equal(connRes.status, 200);
  const connJson = await connRes.json();
  assert.equal(connJson.similarwebConnection.configured, true);
  assert.equal(connJson.similarwebConnection.cookieCount, 2);
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].action, "ggl.similarweb.connection");

  // 2. Sync domain via api-anything
  const syncRes = await routeModule.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/similarweb", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "sync_domain",
        domains: ["haccp-online.ru", "wesetup.ru"],
      }),
    }),
  );
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.snapshots.length, 2);
  assert.equal(syncJson.snapshot.domain, "haccp-online.ru");
  assert.equal(syncJson.snapshot.visitsMonthly, 21400);
  assert.equal(syncJson.snapshot.sourceKind, "agent_import");
  assert.equal(auditEvents.length, 3);
  assert.equal(auditEvents[1].action, "ggl.similarweb.import");
  assert.equal((auditEvents[1].details as { via?: string }).via, "api-anything");

  // Without a subscription the collector returns a SERP-only slice: it must not overwrite the stored Similarweb slice.
  const label = String(syncJson.snapshot.periodLabel);
  const stored = { ...snapshotStore.get(`haccp-online.ru::${label}`) };
  assert.equal(stored.sourceKind, "agent_import");
  const exportRes = await routeModule.GET(new Request("https://wesetup.ru/api/root/gogetlinks/similarweb?export=1"));
  assert.match(exportRes.headers.get("content-disposition") ?? "", /attachment; filename="competitors-\d{4}-\d{2}-\d{2}\.json"/);
  const exported = await exportRes.json();
  assert.equal(exported.count, snapshotStore.size);
  assert.equal(exported.rows.length, snapshotStore.size);
});

test("buildCompetitorBenchmarkReport compares wesetup.ru against competitors and classifies cluster gaps", () => {
  const report = buildCompetitorBenchmarkReport({
    snapshots: [
      {
        id: "snap_ws",
        domain: "wesetup.ru",
        periodLabel: "Jul–Sep 2026",
        visitsMonthly: 800,
        organicSharePct: 54.0,
        paidSharePct: 12.0,
        bouncePct: 39.5,
        pagesPerVisit: 2.1,
        sourceKind: "agent_import",
        clusters: [
          {
            phrase: "бактерицидный журнал",
            trafficSharePct: 10.5,
            channel: "organic",
            mappedTargetUrl: "/journals-info/uv_lamp_runtime",
          },
        ],
      },
      {
        id: "snap_haccp",
        domain: "haccp-online.ru",
        periodLabel: "Jul–Sep 2026",
        visitsMonthly: 16000,
        organicSharePct: 32.0,
        paidSharePct: 28.0,
        bouncePct: 42.0,
        pagesPerVisit: 2.4,
        sourceKind: "agent_import",
        clusters: [
          {
            phrase: "журнал учета фритюрных жиров",
            trafficSharePct: 15.0,
            channel: "organic",
            mappedTargetUrl: "/zhurnal-frityurnyh-zhirov",
          },
          {
            phrase: "бракеражный журнал готовой продукции",
            trafficSharePct: 25.0,
            channel: "paid",
            mappedTargetUrl: "/journals-info/finished_product",
          },
          {
            phrase: "бактерицидный журнал",
            trafficSharePct: 5.0,
            channel: "organic",
            mappedTargetUrl: "/journals-info/uv_lamp_runtime",
          },
        ],
      },
    ],
    topvisorRows: [
      {
        phrase: "журнал учета фритюрных жиров",
        yandexPos: 9,
        googlePos: "--",
        relevantUrl: "/journals-info/fryer_oil",
      },
      {
        phrase: "бактерицидный журнал",
        yandexPos: 2,
        googlePos: 3,
        relevantUrl: "/journals-info/uv_lamp_runtime",
      },
    ],
    existingOrders: [
      {
        targetUrl: "/journals-info/uv_lamp_runtime",
        status: "paid",
      },
    ],
  });

  assert.equal(report.ownDomain, "wesetup.ru");
  assert.equal(report.ownVisitsMonthly, 800);
  assert.equal(report.domains.length, 2);
  assert.equal(report.domains[0].domain, "wesetup.ru");
  assert.equal(report.domains[1].domain, "haccp-online.ru");
  assert.equal(report.domains[1].visitsRatioVsWesetup, 20);
  assert.equal(report.domains[1].estimatedOrganicVisits, 5120);
  assert.equal(report.domains[1].estimatedPaidVisits, 4480);
  assert.equal(report.domains[1].otherSharePct, 40);
  assert.ok(report.domains[1].channelStrategySummary.includes("4"));
  assert.ok(report.actionPlan.length >= 2);
  assert.equal(report.actionPlan[0].kind, "push_top3_links");
  assert.equal(report.actionPlan[0].targetUrl, "/journals-info/fryer_oil");
  assert.match(
    report.actionPlan[0].ctaHref,
    /^\/root\/seo\/links\?targetUrl=%2Fjournals-info%2Ffryer_oil&keyword=/,
  );
  assert.ok(report.summary.totalPotentialMonthlyVisits > 0);

  // Cluster gaps:
  // 1) "журнал учета фритюрных жиров" -> mapped from 301 /zhurnal-frityurnyh-zhirov to /journals-info/fryer_oil, pos #9 -> push_top3
  // 2) "бракеражный журнал готовой продукции" -> unranked, 0 links -> gap_no_rank
  // 3) "бактерицидный журнал" -> pos #2 -> leader
  assert.equal(report.clusterGaps.length, 3);
  assert.equal(report.clusterGaps[0].verdict, "push_top3");
  assert.equal(report.clusterGaps[0].mappedTargetUrl, "/journals-info/fryer_oil");
  assert.equal(report.clusterGaps[0].yandexPos, 9);

  assert.equal(report.clusterGaps[1].verdict, "gap_no_rank");
  assert.equal(report.clusterGaps[1].mappedTargetUrl, "/journals-info/finished_product");
  assert.equal(report.clusterGaps[1].estimatedMonthlyTraffic, 4000);

  assert.equal(report.clusterGaps[2].verdict, "leader");
  assert.equal(report.clusterGaps[2].wesetupSharePct, 10.5);
  assert.equal(report.summary.pushTop3Count, 1);
  assert.equal(report.summary.gapNoRankCount, 1);
  assert.equal(report.summary.leaderCount, 1);
});

test("SERP/site fallback preserves observed phrases and ranks without invented traffic or niche presets", () => {
  const fromSerp = buildCompetitorSnapshotFromSerpAndSite({
    domain: "haccp-online.ru",
    latestDate: "2026-11-19",
    totalKeywords: 198,
    rankedRows: [
      {
        phrase: "бракеражный журнал готовой продукции",
        position: 2,
        url: "https://haccp-online.ru/journals/brakerazh",
      },
      {
        phrase: "бактерицидный журнал",
        position: 5,
        url: "https://haccp-online.ru/journals/uv",
      },
    ],
  });

  assert.equal(fromSerp.domain, "haccp-online.ru");
  assert.equal(fromSerp.periodLabel, "SERP 2026-11-19");
  assert.equal(fromSerp.visitsMonthly, 0);
  assert.equal(fromSerp.organicSharePct, null);
  assert.equal(fromSerp.clusters[0].trafficSharePct, 0);
  assert.equal(fromSerp.clusters[0].source, "topvisor");
  assert.equal(fromSerp.clusters.length, 2);
  assert.equal(
    fromSerp.clusters[0].mappedTargetUrl,
    "/journals-info/finished_product",
  );
  assert.match(fromSerp.clusters[0].notes ?? "", /SERP Topvisor: #2/);

  const fromPreset = buildCompetitorSnapshotFromSerpAndSite({
    domain: "rushaccp.ru",
    totalKeywords: 198,
    rankedRows: [],
  });
  assert.equal(fromPreset.domain, "rushaccp.ru");
  assert.equal(fromPreset.clusters.length, 0);
  assert.equal(fromPreset.visitsMonthly, 0);
});

test("large Similarweb and Topvisor keyword sets survive parsing, persistence, and the benchmark", () => {
  const rows = Array.from({ length: 750 }, (_, i) => ({ SearchTerm: `журнал контроля ${i}`, Volume: i + 1 }));
  const parsed = parseSimilarwebApiPayload("example.org", { Visits: 10000 }, { Data: rows });
  assert.equal(parsed.clusters.length, 750);
  assert.equal(parsed.clusters[0].trafficSharePct, 0, "volume is not a traffic share");
  const stored = encodeSimilarwebClustersPayload(parsed.clusters, parsed.telemetry);
  assert.equal(decodeSimilarwebClustersPayload(stored).clusters[749].source, "similarweb");
  const report = buildCompetitorBenchmarkReport({ snapshots: [{ ...parsed, id: "large", sourceKind: "api_anything", clusters: stored }] });
  assert.equal(report.clusterGaps.length, 750);
  assert.equal(report.clusterGaps[0].source, "similarweb");
  const serp = buildCompetitorSnapshotFromSerpAndSite({ domain: "example.org", totalKeywords: 750, rankedRows: rows.map((r, i) => ({ phrase: r.SearchTerm, position: i + 1 })) });
  assert.equal(serp.clusters.length, 750);
  assert.equal(serp.visitsMonthly, 0);
});

test("parseSimilarwebApiPayload and encode/decodeSimilarwebClustersPayload preserve full Similarweb telemetry, referrals, similar sites, and keyword volume/CPC", () => {
  const snapshot = parseSimilarwebApiPayload(
    "haccp-online.ru",
    {
      SiteName: "haccp-online.ru",
      GlobalRank: { Rank: 1894500 },
      CountryRank: { Rank: 92400 },
      CategoryRank: { Rank: 412, Category: "Business_and_Consumer_Services" },
      Engagments: {
        Visits: 14240,
        BounceRate: 0.416,
        PagePerVisit: 2.34,
        TimeOnSite: 154,
        Month: "09",
        Year: "2026",
      },
      TrafficSources: {
        "Organic Search": 0.248,
        "Paid Search": 0.2327,
        Direct: 0.421,
        Referrals: 0.064,
        Social: 0.028,
        Mail: 0.0063,
      },
      TopCountryShares: [{ CountryCode: "643", Value: 0.924 }],
      TopReferringSites: [
        { Site: "restoranoff.ru", Value: 0.284 },
        { Site: "pitportal.ru", Value: 0.216 },
      ],
      SimilarSites: [
        { Site: "rushaccp.ru", Similarity: 0.864, Rank: 1540000 },
        { Site: "checkoffice.ru", Similarity: 0.742 },
      ],
      TopPages: [{ Url: "/journals/brakeryjournal", Share: 0.186 }],
      TopKeywords: [
        {
          Name: "бракеражный журнал готовой продукции",
          Share: 0.1461,
          Volume: 4858,
          Cpc: 1.28,
          DestUrl: "https://haccp-online.ru/journals/brakeryjournal",
          Position: 2,
        },
      ],
    },
  );

  assert.equal(snapshot.telemetry?.avgVisitDurationSec, 154);
  assert.equal(snapshot.telemetry?.globalRank, 1894500);
  assert.equal(snapshot.telemetry?.countryRank, 92400);
  assert.equal(snapshot.telemetry?.directSharePct, 42.1);
  assert.equal(snapshot.telemetry?.referralsSharePct, 6.4);
  assert.equal(snapshot.telemetry?.topReferrals?.length, 2);
  assert.equal(snapshot.telemetry?.topReferrals?.[0]?.domain, "restoranoff.ru");
  assert.equal(snapshot.telemetry?.similarSites?.length, 2);
  assert.equal(snapshot.telemetry?.similarSites?.[0]?.domain, "rushaccp.ru");
  assert.equal(snapshot.telemetry?.similarSites?.[0]?.affinityPct, 86.4);
  assert.equal(snapshot.clusters[0]?.volume, 4858);
  assert.equal(snapshot.clusters[0]?.cpcUsd, 1.28);
  assert.equal(snapshot.clusters[0]?.competitorPos, 2);

  const encoded = encodeSimilarwebClustersPayload(
    snapshot.clusters,
    snapshot.telemetry,
  );
  const decoded = decodeSimilarwebClustersPayload(encoded);
  assert.equal(decoded.clusters.length, 1);
  assert.equal(decoded.clusters[0]?.phrase, "бракеражный журнал готовой продукции");
  assert.equal(decoded.clusters[0]?.volume, 4858);
  assert.equal(decoded.telemetry.directSharePct, 42.1);
  assert.equal(decoded.telemetry.topReferrals?.[0]?.domain, "restoranoff.ru");

  const benchmark = buildCompetitorBenchmarkReport({
    snapshots: [
      {
        id: "s1",
        domain: "haccp-online.ru",
        periodLabel: snapshot.periodLabel,
        visitsMonthly: snapshot.visitsMonthly,
        organicSharePct: snapshot.organicSharePct,
        paidSharePct: snapshot.paidSharePct,
        bouncePct: snapshot.bouncePct,
        pagesPerVisit: snapshot.pagesPerVisit,
        clusters: encoded,
        sourceKind: "agent_import",
      },
    ],
  });

  assert.equal(benchmark.domains[0]?.avgVisitDurationFormatted, "02:34");
  assert.equal(benchmark.domains[0]?.directSharePct, 42.1);
  assert.equal(benchmark.discoveredReferrals.length, 2);
  assert.equal(benchmark.discoveredSimilarSites.length, 2);
  assert.equal(benchmark.clusterGaps[0]?.volume, 4858);
  assert.equal(benchmark.clusterGaps[0]?.cpcUsd, 1.28);
});


