#!/usr/bin/env node
/**
 * Google Search Console API без зависимостей (аудит SEO 2026-12-10, п. 1–2).
 *
 *   node scripts/gsc.mjs whoami                       — права сервисного аккаунта на ресурс
 *   node scripts/gsc.mjs positions [дней=28] [строк=1000]
 *                                                     — запросы: клики, показы, CTR, средняя позиция (JSON)
 *   node scripts/gsc.mjs pages [дней=28]              — то же по страницам
 *   node scripts/gsc.mjs sitemaps                     — отправленные sitemap и их статус
 *   node scripts/gsc.mjs submit-sitemap [url]         — отправить sitemap заново (нужны права «Владелец»/«Полный доступ»)
 *   node scripts/gsc.mjs inspect <url> [url…]         — статус индексации адресов (URL Inspection API, ≤ 2000 в сутки)
 *
 * Окружение — то же, что у src/lib/seo/search-queries.server.ts:
 *   GSC_SERVICE_ACCOUNT_KEY  путь к JSON-ключу сервисного аккаунта
 *   GSC_SITE_URL             https://wesetup.ru/ или sc-domain:wesetup.ru
 * Переменные можно не экспортировать: скрипт дочитывает их из ./.env.
 */
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const API = "https://searchconsole.googleapis.com";

function env(name) {
  if (process.env[name]) return process.env[name].trim().replace(/^"(.*)"$/, "$1");
  if (!existsSync(".env")) return null;
  const line = readFileSync(".env", "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^"(.*)"$/, "$1") || null : null;
}

async function accessToken(keyPath, scope) {
  const sa = JSON.parse(readFileSync(keyPath, "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope, aud: sa.token_uri ?? "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  const res = await fetch(sa.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`token: HTTP ${res.status} ${JSON.stringify(json)}`);
  return { token: json.access_token, email: sa.client_email };
}

async function call(token, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

function range(days) {
  // Search Console отдаёт данные с задержкой 2–3 дня.
  const end = new Date(Date.now() - 3 * 864e5);
  const start = new Date(end.getTime() - (days - 1) * 864e5);
  const iso = (d) => d.toISOString().slice(0, 10);
  return { startDate: iso(start), endDate: iso(end) };
}

async function main() {
  const [command = "whoami", ...args] = process.argv.slice(2);
  const keyPath = env("GSC_SERVICE_ACCOUNT_KEY");
  const site = env("GSC_SITE_URL") ?? "https://wesetup.ru/";
  if (!keyPath) throw new Error("GSC_SERVICE_ACCOUNT_KEY не задан");
  const write = command === "submit-sitemap";
  const { token, email } = await accessToken(keyPath, write ? "https://www.googleapis.com/auth/webmasters" : "https://www.googleapis.com/auth/webmasters.readonly");
  const siteParam = encodeURIComponent(site);

  if (command === "whoami") {
    const info = await call(token, "GET", `/webmasters/v3/sites/${siteParam}`);
    console.log(JSON.stringify({ serviceAccount: email, ...info }, null, 2));
  } else if (command === "positions" || command === "pages") {
    const days = Number(args[0] ?? 28);
    const rowLimit = Math.min(25000, Number(args[1] ?? 1000));
    const body = { ...range(days), dimensions: [command === "positions" ? "query" : "page"], rowLimit, dataState: "final" };
    const { rows = [] } = await call(token, "POST", `/webmasters/v3/sites/${siteParam}/searchAnalytics/query`, body);
    console.log(JSON.stringify({ site, ...range(days), rows: rows.map((r) => ({ key: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: Math.round(r.ctr * 1000) / 10, position: Math.round(r.position * 10) / 10 })) }, null, 1));
  } else if (command === "sitemaps") {
    console.log(JSON.stringify(await call(token, "GET", `/webmasters/v3/sites/${siteParam}/sitemaps`), null, 2));
  } else if (command === "submit-sitemap") {
    const feed = args[0] ?? new URL("/sitemap.xml", site.startsWith("sc-domain:") ? `https://${site.slice(10)}/` : site).toString();
    await call(token, "PUT", `/webmasters/v3/sites/${siteParam}/sitemaps/${encodeURIComponent(feed)}`);
    console.log(`[gsc] sitemap отправлен: ${feed}`);
  } else if (command === "inspect") {
    if (!args.length) throw new Error("укажите адреса");
    for (const url of args) {
      const { inspectionResult: r } = await call(token, "POST", "/v1/urlInspection/index:inspect", { inspectionUrl: url, siteUrl: site, languageCode: "ru" });
      const idx = r?.indexStatusResult ?? {};
      console.log(JSON.stringify({ url, verdict: idx.verdict, coverage: idx.coverageState, robots: idx.robotsTxtState, indexing: idx.indexingState, lastCrawl: idx.lastCrawlTime, googleCanonical: idx.googleCanonical }));
    }
  } else {
    throw new Error(`неизвестная команда: ${command}`);
  }
}

main().catch((error) => {
  console.error(`[gsc] ${error.message}`);
  process.exit(1);
});
