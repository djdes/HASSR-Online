#!/usr/bin/env node
/**
 * Снимок поисковой видимости для сравнения «до/после» (аудит SEO 2026-12-10, п. 2).
 *
 *   node scripts/seo-baseline.mjs [дней=28] > baseline.json
 *
 * Google — Search Console API: запросы, страницы и пары «запрос → страница»
 * (клики, показы, CTR, средняя позиция). Яндекс позиций по API без
 * Вебмастера не отдаёт, поэтому из Метрики берутся поисковые фразы Яндекса
 * и входы из органики по страницам (визиты, отказы) для обеих систем.
 *
 * Окружение (дочитывается из ./.env): GSC_SERVICE_ACCOUNT_KEY, GSC_SITE_URL,
 * METRIKA_TOKEN, METRIKA_COUNTER_ID. Без зависимостей — запускается на сервере
 * из каталога приложения.
 */
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

function env(name) {
  if (process.env[name]) return process.env[name].trim().replace(/^"(.*)"$/, "$1");
  if (!existsSync(".env")) return null;
  const line = readFileSync(".env", "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^"(.*)"$/, "$1") || null : null;
}

const iso = (d) => d.toISOString().slice(0, 10);

async function googleToken(keyPath) {
  const sa = JSON.parse(readFileSync(keyPath, "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/webmasters.readonly", aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url")}`;
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`google token: HTTP ${res.status}`);
  return json.access_token;
}

async function gsc(token, site, days, dimensions) {
  const end = new Date(Date.now() - 3 * 864e5);
  const start = new Date(end.getTime() - (days - 1) * 864e5);
  const rows = [];
  for (let startRow = 0; ; startRow += 25000) {
    const res = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ startDate: iso(start), endDate: iso(end), dimensions, rowLimit: 25000, startRow, dataState: "final" }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`gsc ${dimensions}: HTTP ${res.status}`);
    const page = json.rows ?? [];
    rows.push(...page.map((r) => ({ keys: r.keys, clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 10) / 10 })));
    if (page.length < 25000) break;
  }
  return { startDate: iso(start), endDate: iso(end), rows };
}

async function metrika(token, counter, days, dimensions, filters) {
  const end = new Date(Date.now() - 864e5);
  const start = new Date(end.getTime() - (days - 1) * 864e5);
  const qs = new URLSearchParams({ ids: counter, date1: iso(start), date2: iso(end), metrics: "ym:s:visits,ym:s:bounceRate", dimensions, filters, limit: "5000", sort: "-ym:s:visits", accuracy: "full" });
  const res = await fetch(`https://api-metrika.yandex.net/stat/v1/data?${qs}`, { headers: { Authorization: `OAuth ${token}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(`metrika ${dimensions}: HTTP ${res.status}`);
  return {
    startDate: iso(start),
    endDate: iso(end),
    rows: json.data.map((d) => ({ keys: d.dimensions.map((x) => x.name), visits: d.metrics[0], bounce: Math.round(d.metrics[1]) })),
  };
}

async function main() {
  const days = Number(process.argv[2] ?? 28);
  const out = { takenAt: new Date().toISOString(), days };
  const keyPath = env("GSC_SERVICE_ACCOUNT_KEY");
  if (keyPath) {
    const token = await googleToken(keyPath);
    const site = env("GSC_SITE_URL") ?? "https://wesetup.ru/";
    out.google = {
      queries: await gsc(token, site, days, ["query"]),
      pages: await gsc(token, site, days, ["page"]),
      queryPages: await gsc(token, site, days, ["query", "page"]),
    };
  }
  const metrikaToken = env("METRIKA_TOKEN");
  const counter = env("METRIKA_COUNTER_ID") ?? env("NEXT_PUBLIC_YANDEX_METRIKA_ID");
  if (metrikaToken && counter) {
    out.metrika = {
      yandexPhrases: await metrika(metrikaToken, counter, days, "ym:s:lastsignSearchPhrase", "ym:s:lastsignSearchEngineRoot=='yandex'"),
      organicLandings: await metrika(metrikaToken, counter, days, "ym:s:startURLPath,ym:s:lastsignSearchEngineRoot", "ym:s:lastsignTrafficSource=='organic'"),
    };
  }
  process.stdout.write(JSON.stringify(out));
}

main().catch((error) => {
  console.error(`[seo-baseline] ${error.message}`);
  process.exit(1);
});
