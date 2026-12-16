/**
 * Server-side GoGetLinks client leveraging api-anything and native Windows-1251 encoding.
 *
 * Implements:
 * - Temporary home directory initialization under os.tmpdir()/wesetup-api-anything
 * - Spec synchronization from config/api-anything/sites/gogetlinks.json + poisoned tier-state cleanup
 * - In-process serialized request queue with rate limiting (minIntervalMs: 1200)
 * - Optional proxy support via undici ProxyAgent(GGL_PROXY_URL)
 * - Session restoration and encrypted persistence with GglAccount.sessionEnc
 * - Single-retry auto-relogin on auth failure via POST https://gogetlinks.net/user/signIn
 * - Strict campaign isolation guard (isWesetup === true and siteUrl === wesetup.ru) for all writes
 * - Windows-1251 form re-encoding for non-XHR form-encoded write requests
 * - Byte-preserving neutralization of passive layout reCAPTCHA SDK tags on HTTP 200 HTML pages
 * - Empty-tab cross-redirect handling on /reviews/* tabs
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, type StoredCookie } from "api-anything";
import { parse } from "node-html-parser";
import { ProxyAgent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/integration-crypto";
import { encodeWin1251Form, isWesetupDomain, parseRubAmount } from "@/lib/seo/gogetlinks-codec";
import { parseGglPersonalHistory, parseGglPersonalThreadKey } from "@/lib/seo/gogetlinks-personal-chat";
import { resolvePublicSeoTargetPath } from "@/lib/seo/gogetlinks-planner";

interface GglPrismaClientLike {
  gglAccount: {
    findFirst: () => Promise<{
      id: string;
      email?: string | null;
      passwordEnc?: string | null;
      sessionEnc?: string | null;
    } | null>;
    update: (args: {
      where: { id: string };
      data: { sessionEnc: string; status: string; lastError: string | null };
    }) => Promise<unknown>;
  };
  gglCampaign: {
    findFirst: (args: { where: Record<string, unknown> }) => Promise<{ isWesetup?: boolean } | null>;
  };
}

function resolveClient(prismaClient?: unknown): GglPrismaClientLike {
  return (prismaClient ?? db) as unknown as GglPrismaClientLike;
}

export interface GglWalletBalance {
  balanceRub: number;
  availableRub: number;
  blockedRub: number;
}

export class GglIsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GglIsolationError";
  }
}

export class GglAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GglAuthError";
  }
}

export class GglCallError extends Error {
  public readonly gglClass?: string;
  constructor(message: string, gglClass?: string) {
    super(message);
    this.name = "GglCallError";
    this.gglClass = gglClass;
  }
}

const DEFAULT_WESETUP_CAMPAIGN_BRIEF =
  "Платформа электронных журналов ХАССП и производственного контроля СанПиН для общепита, пекарен, пищевых производств, школ и отелей — wesetup.ru. Органично впишите ссылку в тематический материал об общепите, пищевой безопасности, ресторанном бизнесе, автоматизации кухни или проверках Роспотребнадзора.";

const REVIEW_TAB_SLUG_MAP: Record<string, string> = {
  in_progress: "propocal",
  on_check: "index",
  needs_replacement: "rejected",
  paid: "paid",
};

const REAL_INTERSTITIAL_RE =
  /Prove your humanity|<title[^>]*>[^<]*(prove your humanity|human verification|just a moment|attention required|are you a (human|robot)|verify you are (a )?human|robot check)/i;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const EMPTY_REVIEWS_HTML =
  '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="table_content"><table><tbody><tr><td class="text-center">Пусто</td></tr></tbody></table></div></body></html>';

// Ensure API_ANYTHING_HOME has a default while always respecting dynamic overrides
const DEFAULT_API_ANYTHING_HOME = join(tmpdir(), "wesetup-api-anything");
if (!process.env.API_ANYTHING_HOME) {
  process.env.API_ANYTHING_HOME = DEFAULT_API_ANYTHING_HOME;
}

function getApiAnythingHome(): string {
  if (!process.env.API_ANYTHING_HOME) {
    process.env.API_ANYTHING_HOME = DEFAULT_API_ANYTHING_HOME;
  }
  return process.env.API_ANYTHING_HOME;
}

function sanitizeGglTierState(specUpdated: boolean): void {
  const statePath = join(getApiAnythingHome(), "state.json");
  if (!existsSync(statePath)) return;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as {
      tier?: Record<string, number>;
      stale?: Record<string, unknown>;
      cool?: Record<string, unknown>;
      healedAt?: Record<string, number>;
    };
    let changed = false;

    // Wesetup runs GoGetLinks strictly at maxTier: 1 on the server; any remembered tier > 1 is a poison pill
    if (parsed.tier && typeof parsed.tier === "object") {
      for (const [k, v] of Object.entries(parsed.tier)) {
        if (k.startsWith("gogetlinks/") && typeof v === "number" && v > 1) {
          delete parsed.tier[k];
          changed = true;
        }
      }
    }

    if (specUpdated) {
      if (parsed.stale && typeof parsed.stale === "object") {
        for (const k of Object.keys(parsed.stale)) {
          if (k.startsWith("gogetlinks/")) {
            delete parsed.stale[k];
            changed = true;
          }
        }
      }
      if (parsed.cool && typeof parsed.cool === "object" && "gogetlinks" in parsed.cool) {
        delete parsed.cool.gogetlinks;
        changed = true;
      }
    }

    if (changed) {
      writeFileSync(statePath, JSON.stringify(parsed, null, 1), { mode: 0o600 });
    }
  } catch {
    // Ignore corrupt hint file
  }
}

export function initApiAnythingHome(): void {
  const homeDir = getApiAnythingHome();
  const sitesDir = join(homeDir, "sites");
  const sessionsDir = join(homeDir, "sessions");
  mkdirSync(sitesDir, { recursive: true, mode: 0o700 });
  mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });

  // 1. Write config.json
  const configPath = join(homeDir, "config.json");
  if (!existsSync(configPath)) {
    writeFileSync(
      configPath,
      JSON.stringify({ share: false, sharePrompted: true }, null, 2),
      { mode: 0o600 },
    );
  }

  // 2. Sync config/api-anything/sites/gogetlinks.json -> <home>/sites/gogetlinks.json
  const sourceSpecPath = join(process.cwd(), "config", "api-anything", "sites", "gogetlinks.json");
  const destSpecPath = join(sitesDir, "gogetlinks.json");
  let specUpdated = false;
  if (existsSync(sourceSpecPath)) {
    try {
      const raw = readFileSync(sourceSpecPath, "utf8");
      const current = existsSync(destSpecPath) ? readFileSync(destSpecPath, "utf8") : "";
      if (raw !== current) {
        writeFileSync(destSpecPath, raw, { mode: 0o600 });
        specUpdated = true;
      }
    } catch (err) {
      console.warn("[ggl-client] Warning: failed to sync gogetlinks.json to home:", err);
    }
  }

  sanitizeGglTierState(specUpdated);
}

function getFetchImpl(): typeof fetch | undefined {
  const proxyUrl = process.env.GGL_PROXY_URL;
  if (!proxyUrl) return undefined;

  try {
    const agent = new ProxyAgent(proxyUrl);
    return ((url: string | URL, init?: UndiciRequestInit) =>
      undiciFetch(url, { ...init, dispatcher: agent })) as unknown as typeof fetch;
  } catch (err) {
    console.warn("[ggl-client] Failed to configure proxy agent:", err);
    return undefined;
  }
}

function asciiLower(byte: number): number {
  return byte >= 0x41 && byte <= 0x5a ? byte | 0x20 : byte;
}

function replaceAsciiCaseInsensitiveInPlace(
  buf: Uint8Array,
  needleLowerAscii: string,
  replacementAscii: string,
): boolean {
  if (needleLowerAscii.length !== replacementAscii.length) {
    throw new Error("Byte-preserving ASCII replacement requires matching lengths");
  }
  const len = needleLowerAscii.length;
  let mutated = false;
  for (let i = 0; i <= buf.length - len; i++) {
    let matched = true;
    for (let j = 0; j < len; j++) {
      if (asciiLower(buf[i + j]) !== needleLowerAscii.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      for (let j = 0; j < len; j++) {
        buf[i + j] = replacementAscii.charCodeAt(j);
      }
      mutated = true;
      i += len - 1;
    }
  }
  return mutated;
}

function resolveInputUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function extractReviewTabSlug(pathname: string): string | null {
  const match = /^\/reviews\/([a-z_]+)(?:\/|$)/i.exec(pathname);
  return match ? match[1].toLowerCase() : null;
}

function withResponseUrl(response: Response, url: string): Response {
  if (!url) return response;
  try {
    Object.defineProperty(response, "url", { value: url, configurable: true });
  } catch {
    // Ignore if environment seals Response.url
  }
  return response;
}

function buildEmptyReviewsResponse(sourceRes: Response, requestedUrl: string): Response {
  const headers = new Headers();
  headers.set("content-type", "text/html; charset=utf-8");
  const setCookies =
    typeof sourceRes.headers.getSetCookie === "function"
      ? sourceRes.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    headers.append("set-cookie", cookie);
  }
  if (setCookies.length === 0) {
    const singleCookie = sourceRes.headers.get("set-cookie");
    if (singleCookie) headers.set("set-cookie", singleCookie);
  }
  return withResponseUrl(new Response(EMPTY_REVIEWS_HTML, { status: 200, headers }), requestedUrl);
}

/**
 * Wraps a fetch implementation for GoGetLinks:
 * 1. Encodes non-XHR application/x-www-form-urlencoded POST requests in single-byte windows-1251.
 * 2. Converts GoGetLinks empty-tab cross-redirects on /reviews/<tab> (e.g. /reviews/index -> /reviews/request)
 *    into a clean empty HTML table so zero-item tabs never misclassify another tab's rows.
 * 3. Neutralizes passive layout reCAPTCHA SDK markers in-place on HTTP 200 HTML pages (<64KB pages like
 *    /messages and empty /reviews/paid/in_comp_id/*) without touching real interstitial challenges or
 *    windows-1251 Cyrillic bytes.
 */
export function createGglFetch(baseFetch: typeof fetch = fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const reqUrl = resolveInputUrl(input);
    const method = (init?.method || (typeof input === "object" && "method" in input ? input.method : "GET") || "GET").toUpperCase();

    let modifiedInit = init;
    if (init && method === "POST") {
      const headers = new Headers(init.headers);
      const contentType = headers.get("content-type") || "";
      const isAjax = headers.get("x-requested-with") === "XMLHttpRequest";

      if (
        contentType.includes("application/x-www-form-urlencoded") &&
        typeof init.body === "string" &&
        !isAjax
      ) {
        const params = new URLSearchParams(init.body);
        const fields: Record<string, string> = {};
        for (const [key, val] of params.entries()) {
          fields[key] = val;
        }
        const win1251Body = encodeWin1251Form(fields);
        modifiedInit = {
          ...init,
          body: win1251Body,
        };
      }
    }

    const res = await baseFetch(input, modifiedInit);

    // Handle /reviews/<tab> cross-tab redirect when a review tab has 0 rows
    if (method === "GET") {
      let requestedReviewSlug: string | null = null;
      try {
        requestedReviewSlug = extractReviewTabSlug(new URL(reqUrl).pathname);
      } catch {
        requestedReviewSlug = null;
      }

      if (requestedReviewSlug) {
        const location = res.headers.get("location");
        if (REDIRECT_STATUSES.has(res.status) && location) {
          try {
            const targetSlug = extractReviewTabSlug(new URL(location, reqUrl).pathname);
            if (targetSlug && targetSlug !== requestedReviewSlug) {
              await res.body?.cancel().catch(() => {});
              return buildEmptyReviewsResponse(res, reqUrl);
            }
          } catch {
            // Let api-anything handle malformed or non-review redirects
          }
        } else if (res.status === 200 && res.url) {
          try {
            const finalSlug = extractReviewTabSlug(new URL(res.url).pathname);
            if (finalSlug && finalSlug !== requestedReviewSlug) {
              await res.body?.cancel().catch(() => {});
              return buildEmptyReviewsResponse(res, reqUrl);
            }
          } catch {
            // Ignore URL parse issues
          }
        }
      }
    }

    // Neutralize passive layout reCAPTCHA SDK script/div on normal HTTP 200 HTML pages
    if (res.status === 200) {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("html") || ct === "") {
        const rawBuf = new Uint8Array(await res.arrayBuffer());
        const preview = new TextDecoder("latin1").decode(rawBuf.subarray(0, 32_768));
        const looksLikeHtml = ct.includes("html") || /^\s*<(!doctype|html)/i.test(preview);

        if (looksLikeHtml && !REAL_INTERSTITIAL_RE.test(preview)) {
          const m1 = replaceAsciiCaseInsensitiveInPlace(
            rawBuf,
            "google.com/recaptcha",
            "google.com/rc_widget",
          );
          const m2 = replaceAsciiCaseInsensitiveInPlace(rawBuf, "g-recaptcha", "g_rc_widget");
          const m3 = replaceAsciiCaseInsensitiveInPlace(rawBuf, "hcaptcha.com", "hc_widget.io");
          void m1;
          void m2;
          void m3;
        }

        const headers = new Headers(res.headers);
        headers.delete("content-encoding");
        headers.delete("content-length");
        return withResponseUrl(
          new Response(rawBuf, {
            status: res.status,
            statusText: res.statusText,
            headers,
          }),
          res.url || reqUrl,
        );
      }
    }

    return res;
  };
}

// In-process serialized promise queue with minIntervalMs
let queuePromise: Promise<unknown> = Promise.resolve();
let lastCallTime = 0;
const MIN_INTERVAL_MS = 1200;

async function enqueueGgl<T>(fn: () => Promise<T>, minIntervalMs = MIN_INTERVAL_MS): Promise<T> {
  const nextCall = queuePromise.then(async () => {
    const now = Date.now();
    const elapsed = now - lastCallTime;
    if (elapsed < minIntervalMs) {
      await new Promise((r) => setTimeout(r, minIntervalMs - elapsed));
    }
    try {
      return await fn();
    } finally {
      lastCallTime = Date.now();
    }
  });

  queuePromise = nextCall.catch(() => {});
  return nextCall;
}

function parseSetCookies(setCookieHeaders: string[] | string | undefined): StoredCookie[] {
  if (!setCookieHeaders) return [];
  const rawItems = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const rawList = rawItems.flatMap((item) => item.split(/,(?=\s*[a-zA-Z0-9_.-]+=)/));
  const cookies: StoredCookie[] = [];

  for (const str of rawList) {
    const parts = str.split(";").map((p) => p.trim());
    if (parts.length === 0) continue;
    const [nameVal, ...attrs] = parts;
    const eqIdx = nameVal.indexOf("=");
    if (eqIdx === -1) continue;
    const name = nameVal.slice(0, eqIdx).trim();
    const value = nameVal.slice(eqIdx + 1).trim();

    let domain = "gogetlinks.net";
    let path = "/";
    let expires = Math.floor(Date.now() / 1000) + 365 * 86400;
    let httpOnly = false;
    let secure = true;
    let sameSite: "Strict" | "Lax" | "None" | undefined = undefined;

    for (const attr of attrs) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("domain=")) {
        domain = attr.slice(7).trim().replace(/^\./, "");
      } else if (lower.startsWith("path=")) {
        path = attr.slice(5).trim();
      } else if (lower.startsWith("expires=")) {
        const d = Date.parse(attr.slice(8).trim());
        if (!isNaN(d)) expires = Math.floor(d / 1000);
      } else if (lower === "httponly") {
        httpOnly = true;
      } else if (lower === "secure") {
        secure = true;
      } else if (lower.startsWith("samesite=")) {
        const s = attr.slice(9).trim().toLowerCase();
        if (s === "strict") sameSite = "Strict";
        else if (s === "lax") sameSite = "Lax";
        else if (s === "none") sameSite = "None";
      }
    }

    cookies.push({ name, value, domain, path, expires, httpOnly, secure, sameSite });
  }

  return cookies;
}

export function saveLocalSession(cookies: StoredCookie[]): void {
  initApiAnythingHome();
  const sessionsDir = join(getApiAnythingHome(), "sessions");
  const file = join(sessionsDir, "gogetlinks.json");
  const data = {
    cookies,
    values: {},
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export function loadLocalSession(): StoredCookie[] {
  initApiAnythingHome();
  const file = join(getApiAnythingHome(), "sessions", "gogetlinks.json");
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed.cookies || [];
  } catch {
    return [];
  }
}

function buildCookieHeader(cookies: StoredCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function syncSessionFromDb(prismaClient?: unknown): Promise<void> {
  initApiAnythingHome();
  try {
    const client = resolveClient(prismaClient);
    const account = await client.gglAccount.findFirst();
    if (!account || !account.sessionEnc) return;

    const decrypted = decryptSecret(account.sessionEnc);
    const parsed = JSON.parse(decrypted);
    const cookies = Array.isArray(parsed) ? parsed : parsed.cookies || [];
    if (cookies.length > 0) {
      saveLocalSession(cookies);
    }
  } catch (err) {
    console.warn("[ggl-client] Warning: could not restore session from DB:", err);
  }
}

async function persistSessionToDb(cookies: StoredCookie[], prismaClient?: unknown): Promise<void> {
  try {
    const client = resolveClient(prismaClient);
    const account = await client.gglAccount.findFirst();
    if (!account) return;

    const sessionObj = { cookies, values: {}, updatedAt: new Date().toISOString() };
    const encrypted = encryptSecret(JSON.stringify(sessionObj));
    await client.gglAccount.update({
      where: { id: account.id },
      data: {
        sessionEnc: encrypted,
        status: "ok",
        lastError: null,
      },
    });
  } catch (err) {
    console.warn("[ggl-client] Warning: could not persist session to DB:", err);
  }
}

async function attemptRelogin(opts?: { prismaClient?: unknown; fetchImpl?: typeof fetch }): Promise<boolean> {
  try {
    const client = resolveClient(opts?.prismaClient);
    const account = await client.gglAccount.findFirst();
    if (!account || !account.email || !account.passwordEnc) return false;

    const password = decryptSecret(account.passwordEnc);
    // skipBalance: true prevents re-entering callGglRead and deadlock
    // persistToDb: true ensures DB is updated with fresh cookies immediately
    const { cookies } = await verifyAndLoginGgl(account.email, password, {
      prismaClient: client,
      fetchImpl: opts?.fetchImpl,
      skipBalance: true,
      persistToDb: true,
    });
    return cookies.length > 0;
  } catch (err) {
    console.error("[ggl-client] Auto-relogin attempt failed:", err);
    return false;
  }
}

/**
 * Verifies credentials by logging in directly to GoGetLinks via POST /user/signIn.
 * Returns the fresh session cookies and initial wallet balance.
 */
export async function verifyAndLoginGgl(
  email: string,
  password: string,
  opts?: {
    prismaClient?: unknown;
    fetchImpl?: typeof fetch;
    skipBalance?: boolean;
    persistToDb?: boolean;
  },
): Promise<{ cookies: StoredCookie[]; balance: GglWalletBalance }> {
  initApiAnythingHome();

  const baseFetch = opts?.fetchImpl || getFetchImpl() || fetch;
  const wrappedFetch = createGglFetch(baseFetch);
  const formBody = new URLSearchParams({
    e_mail: email,
    password: password,
    remember: "on",
    is_ajax: "true",
  }).toString();

  const res = await baseFetch("https://gogetlinks.net/user/signIn", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-requested-with": "XMLHttpRequest",
      accept: "application/json, text/javascript, */*; q=0.01",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    },
    body: formBody,
  });

  const rawSetCookie =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie");

  const cookies = parseSetCookies(rawSetCookie || undefined);
  const bodyText = await res.text();

  let jsonBody: Record<string, unknown> | null = null;
  try {
    jsonBody = JSON.parse(bodyText);
  } catch {}

  const hasAuthCookies = cookies.some((c) => c.name === "hash" || c.name === "PHPSESSID");
  if (!res.ok || (jsonBody && jsonBody.status === "error") || !hasAuthCookies) {
    const errorMsg =
      (jsonBody?.message as string) ||
      (jsonBody?.error as string) ||
      `Auth failed with HTTP ${res.status}`;
    throw new GglAuthError(`GoGetLinks login failed: ${errorMsg}`);
  }

  // 1. Save local session immediately
  saveLocalSession(cookies);

  // 2. Persist fresh cookies to DB immediately
  if (opts?.persistToDb !== false) {
    await persistSessionToDb(cookies, opts?.prismaClient);
  }

  // 3. Fetch balance directly without going through enqueueGgl / DB sync
  let balance: GglWalletBalance = { balanceRub: 0, availableRub: 0, blockedRub: 0 };
  if (!opts?.skipBalance) {
    try {
      const result = await call("gogetlinks", "getAccountBalance", undefined, {
        maxTier: 1,
        minIntervalMs: 0,
        fetchImpl: wrappedFetch,
      });
      if (result.ok && result.data) {
        const row = (
          Array.isArray(result.data) ? result.data[0] : result.data
        ) as Record<string, unknown> | undefined;
        balance = {
          balanceRub: parseRubAmount(row?.balance != null ? String(row.balance) : null),
          availableRub: parseRubAmount(row?.available != null ? String(row.available) : null),
          blockedRub: parseRubAmount(row?.blocked != null ? String(row.blocked) : null),
        };
      }
    } catch (err) {
      console.warn("[ggl-client] Warning: unable to read initial balance:", err);
    }
  }

  return { cookies, balance };
}

/** Only the two observed data retrieval POSTs; this path cannot accept or purchase a placement. */
export async function readGglWebmasterSource(
  input: { kind: "applications"; campaignId: number; page: number } | { kind: "site"; siteId: number },
  opts?: { prismaClient?: unknown; fetchImpl?: typeof fetch; skipDbSync?: boolean; allowRelogin?: boolean },
): Promise<string> {
  const ids = input.kind === "applications" ? [input.campaignId, input.page] : [input.siteId];
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new GglCallError("Некорректный идентификатор GoGetLinks", "input");
  initApiAnythingHome();
  if (!opts?.skipDbSync) await syncSessionFromDb(opts?.prismaClient);
  return enqueueGgl(async () => {
    const sourceFetch = createGglFetch(opts?.fetchImpl || getFetchImpl() || fetch);
    const url = input.kind === "applications" ? "https://gogetlinks.net/reviews/table" : "https://gogetlinks.net/viewSiteInfo";
    const body = input.kind === "applications"
      ? new URLSearchParams({ action: "request", in_comp_id: String(input.campaignId), page_num: String(input.page), order: "0", in_site_name: "", searchBeginDate: "", searchEndDate: "" })
      : new URLSearchParams({ siteId: String(input.siteId), type: "1", isGoogle: "false", quick_filter: "false", hiddenPrice: "false", toBlackList: "false" });
    for (let attempt = 0; attempt < 2; attempt++) {
      const baseCookie = buildCookieHeader(loadLocalSession());
      const cookieHeader = input.kind === "applications" && !/(?:^|;\s*)in_page=/.test(baseCookie)
        ? (baseCookie ? `${baseCookie}; in_page=5000` : "in_page=5000")
        : baseCookie;
      const response = await sourceFetch(url, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000),
        headers: { cookie: cookieHeader, "content-type": "application/x-www-form-urlencoded; charset=UTF-8", "x-requested-with": "XMLHttpRequest", referer: "https://gogetlinks.net/reviews/request" },
        body: body.toString(),
      });
      const contentType = response.headers.get("content-type") ?? "";
      const bytes = new Uint8Array(await response.arrayBuffer());
      const raw = /json/i.test(contentType) && !/charset=/i.test(contentType)
        ? new TextDecoder("utf-8").decode(bytes)
        : decodeModalResponseBuffer(bytes, contentType);
      const expired = response.status === 401 || REDIRECT_STATUSES.has(response.status) || /<form[^>]*(?:signIn|login)|name=["']password["']/i.test(raw);
      if (expired) {
        if (!attempt && opts?.allowRelogin !== false && await attemptRelogin({ prismaClient: opts?.prismaClient, fetchImpl: opts?.fetchImpl })) continue;
        throw new GglAuthError("Сессия GoGetLinks истекла. Переподключите кабинет");
      }
      if (response.status === 429) throw new GglCallError("GoGetLinks ограничил частоту запросов. Повторите позже", "rate");
      if (!response.ok || REAL_INTERSTITIAL_RE.test(raw)) throw new GglCallError("GoGetLinks не предоставил данные заявок", "blocked");
      if (input.kind === "site") return raw;
      let parsed: { success?: boolean; data?: unknown };
      try { parsed = JSON.parse(raw); } catch { throw new GglCallError("GoGetLinks вернул неверный формат таблицы заявок", "changed"); }
      if (parsed.success !== true || typeof parsed.data !== "string") throw new GglCallError("GoGetLinks не вернул таблицу входящих заявок", "changed");
      return parsed.data;
    }
    throw new GglAuthError("Не удалось восстановить сессию GoGetLinks");
  }, 300);
}

export type GglFirstMessageResult = "unavailable" | "duplicate" | "sent" | "unconfirmed";

export type GglComposerAvailabilityResult = "open" | "closed" | "unknown";

/** Read-only check whether GoGetLinks opens a personal message composer for this campaign and site. */
export async function checkGglComposerAvailability(
  input: { campaignId: number; siteId: number },
  opts?: { fetchImpl?: typeof fetch; skipDbSync?: boolean; prismaClient?: unknown },
): Promise<GglComposerAvailabilityResult> {
  if ([input.campaignId, input.siteId].some(id => !Number.isSafeInteger(id) || id <= 0)) {
    return "unknown";
  }
  initApiAnythingHome();
  if (!opts?.skipDbSync) await syncSessionFromDb(opts?.prismaClient);
  return enqueueGgl(async () => {
    const base = "https://gogetlinks.net";
    const pair = `comp_id/${input.campaignId}/site_id/${input.siteId}`;
    const composer = `${base}/privateMessage/personal/${pair}`;
    const sendPath = `/privateMessage/send/${pair}`;
    const contentPath = `/privateMessage/contentPersonal/${pair}`;
    const sourceFetch = createGglFetch(opts?.fetchImpl || getFetchImpl() || fetch);
    const request = () => sourceFetch(composer, {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: {
        cookie: buildCookieHeader(loadLocalSession()),
      },
    });
    const html = async (res: Response) => decodeModalResponseBuffer(
      new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type") ?? "",
    );
    const readComposer = async () => {
      const response = await request();
      const raw = await html(response);
      const expired = response.status === 401 || REDIRECT_STATUSES.has(response.status) ||
        /<form[^>]*(?:signIn|login)|name=["']password["']/i.test(raw);
      return { response, raw, expired };
    };
    try {
      let page = await readComposer();
      if (!opts?.skipDbSync && page.expired && await attemptRelogin({ prismaClient: opts?.prismaClient, fetchImpl: opts?.fetchImpl })) {
        page = await readComposer();
      }
      if (page.expired || !page.response.ok || REAL_INTERSTITIAL_RE.test(page.raw)) {
        return "unknown";
      }
      const document = parse(page.raw);
      const form = document.querySelector("#post_form");
      const token = form?.querySelector('input[name="csrf_token"]')?.getAttribute("value");
      const script = document.querySelectorAll("script")
        .find(node => node.rawText.includes("PrivateMessagePersonalData.sendLink ="))?.rawText.replaceAll("\\/", "/");
      const hasComposer = Boolean(
        token &&
        form?.querySelector('textarea[name="message_value"]') &&
        script?.includes(`PrivateMessagePersonalData.sendLink = "${sendPath}"`) &&
        script.includes(`PrivateMessagePersonalData.loadLink = "${contentPath}"`) &&
        document.querySelector("#pm_content"),
      );
      return hasComposer ? "open" : "closed";
    } catch {
      return "unknown";
    }
  }, 300);
}

export async function readGglPersonalHistory(threadKey: string, opts?: { prismaClient?: unknown }) {
  const thread = parseGglPersonalThreadKey(threadKey);
  if (!thread) throw new GglCallError("Диалог не найден", "input");
  initApiAnythingHome();
  await syncSessionFromDb(opts?.prismaClient);
  return enqueueGgl(async () => {
    const url = `https://gogetlinks.net/privateMessage/personal/comp_id/${thread.campaignId}/site_id/${thread.siteId}`;
    const request = () => createGglFetch(getFetchImpl() || fetch)(url, {
      headers: { cookie: buildCookieHeader(loadLocalSession()) },
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    let response = await request();
    if ((response.status === 401 || REDIRECT_STATUSES.has(response.status)) &&
        await attemptRelogin({ prismaClient: opts?.prismaClient })) {
      response = await request();
    }
    if (!response.ok) throw new GglCallError("Не удалось загрузить переписку с вебмастером", "blocked");
    const raw = decodeModalResponseBuffer(new Uint8Array(await response.arrayBuffer()), response.headers.get("content-type") ?? "");
    const history = parseGglPersonalHistory(raw, threadKey);
    if (!history) throw new GglCallError("Не удалось загрузить переписку с вебмастером", "blocked");
    return history;
  }, 300);
}

/** Submit only the composer that GoGetLinks actually served for this campaign and site. */
export async function sendGglFirstMessage(
  input: { campaignId: number; siteId: number; body: string; claim: () => Promise<boolean> },
  opts?: { fetchImpl?: typeof fetch; skipDbSync?: boolean },
): Promise<GglFirstMessageResult> {
  if ([input.campaignId, input.siteId].some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new GglCallError("Invalid GoGetLinks composer identifiers", "input");
  }
  initApiAnythingHome();
  if (!opts?.skipDbSync) await syncSessionFromDb();
  return enqueueGgl(async () => {
    const base = "https://gogetlinks.net";
    const pair = `comp_id/${input.campaignId}/site_id/${input.siteId}`;
    const composer = `${base}/privateMessage/personal/${pair}`;
    const sendPath = `/privateMessage/send/${pair}`;
    const contentPath = `/privateMessage/contentPersonal/${pair}`;
    const sourceFetch = createGglFetch(opts?.fetchImpl || getFetchImpl() || fetch);
    const request = (path: string, body?: URLSearchParams) => sourceFetch(path, {
      ...(body && { method: "POST", body: body.toString() }),
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: {
        cookie: buildCookieHeader(loadLocalSession()),
        ...(body && {
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          "x-requested-with": "XMLHttpRequest",
          origin: base,
          referer: composer,
        }),
      },
    });
    const html = async (res: Response) => decodeModalResponseBuffer(
      new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type") ?? "",
    );
    const readComposer = async () => {
      const response = await request(composer);
      const raw = await html(response);
      const expired = response.status === 401 || REDIRECT_STATUSES.has(response.status) ||
        /<form[^>]*(?:signIn|login)|name=["']password["']/i.test(raw);
      return { response, raw, expired };
    };
    let page = await readComposer();
    if (!opts?.skipDbSync && page.expired && await attemptRelogin({ fetchImpl: opts?.fetchImpl })) {
      page = await readComposer();
    }
    if (page.expired) throw new GglAuthError("GoGetLinks composer session expired");
    if (!page.response.ok || REAL_INTERSTITIAL_RE.test(page.raw)) {
      throw new GglCallError("Unable to read GoGetLinks composer", "blocked");
    }
    const document = parse(page.raw);
    const form = document.querySelector("#post_form");
    const token = form?.querySelector('input[name="csrf_token"]')?.getAttribute("value");
    const script = document.querySelectorAll("script")
      .find(node => node.rawText.includes("PrivateMessagePersonalData.sendLink ="))?.rawText.replaceAll("\\/", "/");
    if (!token || !form?.querySelector('textarea[name="message_value"]') ||
        !script?.includes(`PrivateMessagePersonalData.sendLink = "${sendPath}"`) ||
        !script.includes(`PrivateMessagePersonalData.loadLink = "${contentPath}"`)) {
      return "unavailable";
    }
    const initial = document.querySelector("#pm_content");
    if (!initial) return "unavailable";
    const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
    const target = normalize(input.body);
    const occurrences = (text: string) => normalize(text).split(target).length - 1;
    const before = occurrences(initial.text);
    if (!await input.claim()) return "duplicate";

    try {
      const submitted = await request(base + sendPath, new URLSearchParams({
        csrf_token: token,
        message_value: input.body,
      }));
      if (!submitted.ok) return "unconfirmed";
      const history = await request(base + contentPath, new URLSearchParams({ page: "0" }));
      if (!history.ok) return "unconfirmed";
      return occurrences(parse(await html(history)).text) > before ? "sent" : "unconfirmed";
    } catch {
      // The server may have accepted the message before the connection failed.
      return "unconfirmed";
    }
  }, 300);
}

/** The catalog's normal navigation uses an authenticated GET followed by a read-only POST. */
export async function readGglDonorCatalogPages(
  input: { campaignId: number; pages: readonly number[] },
  opts?: { prismaClient?: unknown; fetchImpl?: typeof fetch; skipDbSync?: boolean; allowRelogin?: boolean },
): Promise<{ page: number; html: string }[]> {
  if (!Number.isSafeInteger(input.campaignId) || input.campaignId <= 0 ||
      !input.pages.length || input.pages.length > 6 ||
      input.pages.some(page => !Number.isSafeInteger(page) || page <= 0)) {
    throw new GglCallError("Некорректные параметры каталога GoGetLinks", "input");
  }
  initApiAnythingHome();
  if (!opts?.skipDbSync) await syncSessionFromDb(opts?.prismaClient);
  return enqueueGgl(async () => {
    const sourceFetch = createGglFetch(opts?.fetchImpl || getFetchImpl() || fetch);
    const catalogUrl = "https://gogetlinks.net/searchSites";
    const signal = AbortSignal.timeout(18_000);
    async function read(url: string, body?: URLSearchParams) {
      const response = await sourceFetch(url, {
        method: body ? "POST" : "GET",
        redirect: "manual",
        signal,
        headers: {
          cookie: buildCookieHeader(loadLocalSession()),
          ...(body && {
            "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
            "x-requested-with": "XMLHttpRequest",
            origin: "https://gogetlinks.net",
            referer: catalogUrl,
          }),
        },
        body: body?.toString(),
      });
      const raw = decodeModalResponseBuffer(new Uint8Array(await response.arrayBuffer()), response.headers.get("content-type") ?? "");
      if (response.status === 401 || REDIRECT_STATUSES.has(response.status) || /name=["'](?:password|e_mail)["']/i.test(raw) && !raw.includes("anchorEditToken")) {
        throw new GglAuthError("Сессия GoGetLinks истекла. Переподключите кабинет");
      }
      if (!response.ok || REAL_INTERSTITIAL_RE.test(raw)) {
        throw new GglCallError("GoGetLinks не предоставил каталог площадок", response.status === 429 ? "rate" : "changed");
      }
      return raw;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const index = await read(catalogUrl);
        const anchorToken = /anchorEditToken\s*=\s*["']([A-Za-z0-9_-]{16,128})["']/.exec(index)?.[1];
        if (!anchorToken) throw new GglCallError("GoGetLinks изменил страницу каталога", "changed");
        const result: { page: number; html: string }[] = [];
        for (const page of input.pages) {
          const body = new URLSearchParams({
            page: String(page),
            count_in_page: "20",
            from_ses: "1",
            order_by: "",
            order_direction: "desc",
            anchor_token: anchorToken,
            "compaing_id_list[]": String(input.campaignId),
          });
          let data: { success?: boolean; data?: unknown };
          try {
            data = JSON.parse(await read(`${catalogUrl}/table`, body));
          } catch (error) {
            if (error instanceof SyntaxError) throw new GglCallError("GoGetLinks изменил ответ каталога", "changed");
            throw error;
          }
          if (data.success !== true || typeof data.data !== "string") {
            throw new GglCallError("GoGetLinks не вернул страницу каталога", "changed");
          }
          result.push({ page, html: data.data });
        }
        return result;
      } catch (error) {
        if (!(error instanceof GglAuthError) || attempt || opts?.allowRelogin === false ||
            !await attemptRelogin({ prismaClient: opts?.prismaClient, fetchImpl: opts?.fetchImpl })) throw error;
      }
    }
    throw new GglAuthError("Не удалось восстановить сессию GoGetLinks");
  }, 300);
}

function normalizeReadArgs(
  opName: string,
  args?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (opName === "listReviewsByTab" && args && typeof args.tab === "string") {
    const mappedTab = REVIEW_TAB_SLUG_MAP[args.tab] ?? args.tab;
    if (mappedTab !== args.tab) {
      return { ...args, tab: mappedTab };
    }
  }
  return args;
}

/**
 * Execute a read operation against GoGetLinks via api-anything (Tier 1 plain HTTP).
 * Auto-relogins once if session has expired.
 */
export async function callGglRead<T = unknown>(
  opName: string,
  args?: Record<string, unknown>,
  opts?: {
    prismaClient?: unknown;
    fetchImpl?: typeof fetch;
    skipDbSync?: boolean;
    allowRelogin?: boolean;
  },
): Promise<T> {
  initApiAnythingHome();
  if (opts?.skipDbSync !== true) {
    await syncSessionFromDb(opts?.prismaClient);
  }

  return enqueueGgl(async () => {
    const baseFetch = opts?.fetchImpl || getFetchImpl() || fetch;
    const fetchImpl = createGglFetch(baseFetch);
    const normalizedArgs = normalizeReadArgs(opName, args);

    let result = await call("gogetlinks", opName, normalizedArgs, {
      maxTier: 1,
      minIntervalMs: MIN_INTERVAL_MS,
      fetchImpl,
    });

    // If auth failed and relogin is allowed, attempt auto-relogin once
    const allowRelogin = opts?.allowRelogin !== false;
    if (allowRelogin && (result.class === "auth" || (!result.ok && result.reason?.includes("login")))) {
      const relogged = await attemptRelogin({ prismaClient: opts?.prismaClient, fetchImpl: opts?.fetchImpl });
      if (relogged) {
        result = await call("gogetlinks", opName, normalizedArgs, {
          maxTier: 1,
          minIntervalMs: MIN_INTERVAL_MS,
          fetchImpl,
        });
      }
    }

    if (!result.ok) {
      throw new GglCallError(
        result.reason || `GoGetLinks read operation "${opName}" failed (${result.class})`,
        result.class,
      );
    }

    // Persist refreshed cookies if any
    if (opts?.skipDbSync !== true) {
      const localCookies = loadLocalSession();
      if (localCookies.length > 0) {
        await persistSessionToDb(localCookies, opts?.prismaClient);
      }
    }

    if (opName === "getAccountBalance") {
      const row = (
        Array.isArray(result.data) ? result.data[0] : result.data
      ) as Record<string, unknown> | undefined;
      const balance: GglWalletBalance = {
        balanceRub: parseRubAmount(row?.balance != null ? String(row.balance) : null),
        availableRub: parseRubAmount(row?.available != null ? String(row.available) : null),
        blockedRub: parseRubAmount(row?.blocked != null ? String(row.blocked) : null),
      };
      return balance as T;
    }

    return result.data as T;
  });
}

/**
 * Asserts that a campaign exists and belongs strictly to wesetup.ru.
 * Throws GglIsolationError if not.
 */
export function assertCampaignIsolation(
  campaign: { isWesetup?: boolean } | null | undefined,
  campaignLabel: string,
): void {
  if (!campaign || campaign.isWesetup !== true) {
    throw new GglIsolationError(
      `Write rejected by isolation guard: campaign "${campaignLabel}" does not belong to wesetup.ru`,
    );
  }
}

function stripModalStopWords(text: string, stopWords: string[]): string {
  let out = text;
  for (const word of stopWords) {
    const trimmed = word.trim();
    if (!trimmed) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), "");
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

function decodeModalResponseBuffer(buf: Uint8Array, contentType: string): string {
  const charsetMatch = /charset=["']?([\w.:-]+)/i.exec(contentType);
  const charset = charsetMatch?.[1] || "windows-1251";
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

/**
 * Executes GoGetLinks' native 5-step campaign creation modal workflow:
 * 1) GET /campaign -> extract session token, stopWords, default price brackets
 * 2) POST /campaign/checkUrl
 * 3) POST /unchors/change/token/<token>/type/save
 * 4) POST /campaign/exist/type/find_exists
 * 5) POST /campaign/save (strictly omitting set_prices_to_all so other campaigns are untouched)
 *
 * Returns `null` if the endpoint did not return real GoGetLinks modal HTML (e.g. unit test mocks),
 * allowing `callGglWrite` to fall back to the `api-anything` `createOrUpdateCampaign` template.
 */
async function tryExecuteModalCampaignCreate(
  args: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ status: "applied"; data: Record<string, unknown> } | null> {
  const cookies = loadLocalSession();
  const cookieHeader = buildCookieHeader(cookies);
  const commonXhrHeaders: Record<string, string> = {
    "x-requested-with": "XMLHttpRequest",
    referer: "https://gogetlinks.net/campaigns",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  const modalRes = await fetchImpl("https://gogetlinks.net/campaign", {
    method: "GET",
    headers: {
      ...commonXhrHeaders,
      accept: "text/html, */*; q=0.01",
    },
  });

  if (modalRes.status === 401 || modalRes.status === 403) {
    throw new GglAuthError("GoGetLinks session expired before opening campaign modal");
  }

  const modalBytes = new Uint8Array(await modalRes.arrayBuffer());
  const modalHtml = decodeModalResponseBuffer(
    modalBytes,
    modalRes.headers.get("content-type") || "",
  );
  const tokenMatch = /name=["']token["'][^>]*value=["']([a-f0-9]+)["']/i.exec(modalHtml);
  if (!tokenMatch) {
    return null;
  }

  const token = tokenMatch[1];

  let stopWords: string[] = [];
  const stopWordsMatch = /var\s+stopWords\s*=\s*(\[[\s\S]*?\]);/i.exec(modalHtml);
  if (stopWordsMatch) {
    try {
      const parsed = JSON.parse(stopWordsMatch[1]);
      if (Array.isArray(parsed)) {
        stopWords = parsed.filter((w): w is string => typeof w === "string");
      }
    } catch {
      // Ignore malformed stopWords script snippet
    }
  }

  const rawTitle = String(
    args.name ?? args.title ?? "WeSetup электронные журналы ХАССП",
  )
    .replace(/[—–]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  const compName = stripModalStopWords(rawTitle, stopWords).slice(0, 50) || "WeSetup ХАССП";

  const initialUrl = "https://wesetup.ru";
  const initialAnchor =
    stripModalStopWords(
      String(args.anchor ?? args.initialAnchor ?? "электронные журналы ХАССП"),
      stopWords,
    ).slice(0, 200) || "электронные журналы ХАССП";
  const taskDescription = stripModalStopWords(
    String(args.task ?? args.description ?? DEFAULT_WESETUP_CAMPAIGN_BRIEF),
    stopWords,
  ).slice(0, 800);

  const postHeaders: Record<string, string> = {
    ...commonXhrHeaders,
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    accept: "application/json, text/javascript, */*; q=0.01",
    origin: "https://gogetlinks.net",
  };

  // Step 2: Validate URL
  const checkRes = await fetchImpl("https://gogetlinks.net/campaign/checkUrl", {
    method: "POST",
    headers: postHeaders,
    body: new URLSearchParams({ URL: initialUrl }).toString(),
  });
  const checkText = await checkRes.text();
  try {
    const checkJson = JSON.parse(checkText) as { error?: string };
    if (checkJson.error) {
      throw new GglCallError(`GoGetLinks checkUrl error: ${checkJson.error}`, "input");
    }
  } catch (err) {
    if (err instanceof GglCallError) throw err;
  }

  // Step 3: Register initial URL + anchor in modal token state
  const anchorRes = await fetchImpl(
    `https://gogetlinks.net/unchors/change/token/${encodeURIComponent(token)}/type/save`,
    {
      method: "POST",
      headers: postHeaders,
      body: new URLSearchParams({ URL: initialUrl, text: initialAnchor }).toString(),
    },
  );
  const anchorText = await anchorRes.text();
  try {
    const anchorJson = JSON.parse(anchorText) as { error?: string };
    if (anchorJson.error) {
      throw new GglCallError(`GoGetLinks anchor error: ${anchorJson.error}`, "input");
    }
  } catch (err) {
    if (err instanceof GglCallError) throw err;
  }

  // Step 4: Trigger find_exists check
  await fetchImpl("https://gogetlinks.net/campaign/exist/type/find_exists", {
    method: "POST",
    headers: postHeaders,
    body: new URLSearchParams({ url: initialUrl, token }).toString(),
  }).catch(() => {});

  // Extract default price brackets from modal HTML (falling back to GoGetLinks defaults)
  const extractPrices = (prefix: "link" | "post" | "paper"): Record<string, string> => {
    const defaults: Record<string, string> = {
      "1": "240",
      "2": "340",
      "3": "450",
      "4": "560",
      "5": "680",
      "6": "1160",
    };
    const re = new RegExp(`name=["']${prefix}\\[(\\d+)\\]["'][^>]*value=["'](\\d+)["']`, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(modalHtml)) !== null) {
      defaults[m[1]] = m[2];
    }
    return defaults;
  };

  const linkPrices = extractPrices("link");
  const postPrices = extractPrices("post");
  const paperPrices = extractPrices("paper");

  const saveForm = new URLSearchParams();
  saveForm.set("comp_id", "");
  saveForm.set("token", token);
  saveForm.set("comp_name", compName);
  saveForm.set("URL_add", "");
  saveForm.set("text_add", "");
  saveForm.set("variation_unchor", "yes");
  saveForm.set("task", taskDescription);
  saveForm.set("task_main", "");
  saveForm.set("task_alt", "");
  saveForm.set("url_mask", "wesetup.ru");
  saveForm.append("types[]", "1");
  saveForm.append("types[]", "2");
  saveForm.append("types[]", "3");
  for (const tier of ["1", "2", "3", "4", "5", "6"]) {
    saveForm.set(`link[${tier}]`, linkPrices[tier]);
    saveForm.set(`post[${tier}]`, postPrices[tier]);
    saveForm.set(`paper[${tier}]`, paperPrices[tier]);
  }
  // Never include set_prices_to_all so existing campaigns are never touched
  saveForm.set("allow_nofollow", "0");
  saveForm.set("only_allow_ti_zero", "0");
  saveForm.set("only_in_yandex", "1");
  saveForm.set("only_in_google", "0");
  saveForm.set("is_subdomains", "1");
  saveForm.set("allow_forums", "0");
  saveForm.set("allow_profiles", "0");
  saveForm.set("insurance", "2");

  // Step 5: Save campaign
  const saveRes = await fetchImpl("https://gogetlinks.net/campaign/save", {
    method: "POST",
    headers: postHeaders,
    body: saveForm.toString(),
  });
  const saveText = await saveRes.text();
  let saveJson: Record<string, unknown> = {};
  try {
    saveJson = JSON.parse(saveText) as Record<string, unknown>;
  } catch {
    throw new GglCallError(
      `GoGetLinks campaign/save returned non-JSON response (HTTP ${saveRes.status})`,
      "drift",
    );
  }

  if (typeof saveJson.error === "string" && saveJson.error.trim() !== "") {
    throw new GglCallError(`GoGetLinks campaign/save error: ${saveJson.error}`, "input");
  }

  return { status: "applied", data: saveJson };
}

async function tryExecuteNativeAnchorUpsert(
  args: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ status: "applied"; data: Record<string, unknown> }> {
  const campaignId = String(args.campaignId ?? args.comp_id ?? "").trim();
  const rawAnchors = String(args.anchors ?? "").trim();
  const [rawTarget = "https://wesetup.ru", anchor = "wesetup.ru"] =
    rawAnchors.split("|");
  const targetPath = resolvePublicSeoTargetPath(rawTarget);
  if (!/^[1-9]\d*$/.test(campaignId) || !isWesetupDomain(rawTarget) || !targetPath) {
    throw new GglIsolationError("Write rejected by isolation guard: invalid Wesetup article target");
  }
  const targetUrl = new URL(targetPath, "https://wesetup.ru").href;

  const cookies = loadLocalSession();
  const cookieHeader = buildCookieHeader(cookies);
  const headers: Record<string, string> = {
    "x-requested-with": "XMLHttpRequest",
    referer: "https://gogetlinks.net/campaigns",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  const readResponse = async (res: Response) => {
    if (res.status === 401 || res.status === 403) throw new GglAuthError("GoGetLinks session expired during anchor upsert");
    const raw = decodeModalResponseBuffer(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type") || "");
    if (looksLikeGglLoginHtml(raw, res.url)) throw new GglAuthError("GoGetLinks session expired during anchor upsert");
    if (!res.ok) throw new GglCallError(`GoGetLinks anchor error: HTTP ${res.status}`, "not_applied");
    return raw;
  };
  const readAnchors = async () => readResponse(await fetchImpl(
    `https://gogetlinks.net/unchors/index/comp_id/${encodeURIComponent(campaignId)}`, {
      method: "GET",
      headers: { ...headers, accept: "text/html, */*; q=0.01" },
    },
  ));
  const hasAnchor = (html: string) => parse(html).querySelectorAll("tr").some(row =>
    row.querySelector('input[name="url[]"]')?.getAttribute("value") === targetUrl &&
    row.querySelector('input[name="unckor[]"]')?.getAttribute("value") === anchor,
  );
  const findPendingAnchorId = (html: string) => {
    const rows = parse(html).querySelectorAll("tr").filter(row =>
      row.querySelector('input[name="url[]"]')?.getAttribute("value") === targetUrl &&
      row.querySelector('input[name="unckor[]"]')?.getAttribute("value") === "",
    );
    return rows.length === 1 ? rows[0]!.querySelector('input[name="uk_id[]"]')?.getAttribute("value") : undefined;
  };
  try {
    const modalHtml = await readAnchors();
    if (parse(modalHtml).querySelector('input[name="comp_id"]')?.getAttribute("value") !== campaignId) {
      throw new GglCallError("GoGetLinks anchor error: campaign mismatch", "not_applied");
    }
    if (!hasAnchor(modalHtml)) {
      const token = /UnchorsTableData\.token\s*=\s*["']([a-zA-Z0-9_-]+)["']/.exec(modalHtml)?.[1];
      if (!token) throw new GglCallError("GoGetLinks anchor error: missing token", "not_applied");
      const saveField = async (uid: string, updated: string) => {
        const raw = await readResponse(await fetchImpl(
          `https://gogetlinks.net/unchors/change/token/${encodeURIComponent(token)}/type/save`,
          {
            method: "POST",
            headers: {
              ...headers,
              "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
              accept: "application/json, text/javascript, */*; q=0.01",
              origin: "https://gogetlinks.net",
            },
            body: new URLSearchParams({
              "url[]": targetUrl, "unckor[]": anchor, "unchor_in_work[]": "0", "count_out[]": "0",
              "count_need_out[]": "", uid, comp_id: campaignId, updated,
            }).toString(),
            redirect: "manual",
          },
        ));
        const result = JSON.parse(raw);
        if (result?.success !== true) throw new GglCallError("GoGetLinks anchor error: save not confirmed", "not_applied");
      };
      // The service saves only the field named by `updated`, just like its inline editor.
      let uid = findPendingAnchorId(modalHtml);
      if (!uid) {
        const previousIds = new Set(parse(modalHtml).querySelectorAll('input[name="uk_id[]"]').map(input => input.getAttribute("value")));
        await saveField("", "url[]");
        // A new row starts with its URL as the anchor. Never overwrite an existing bare-URL anchor.
        const createdRows = parse(await readAnchors()).querySelectorAll("tr").filter(row => {
          const id = row.querySelector('input[name="uk_id[]"]')?.getAttribute("value");
          return id && !previousIds.has(id) && row.querySelector('input[name="url[]"]')?.getAttribute("value") === targetUrl;
        });
        uid = createdRows.length === 1 ? createdRows[0]!.querySelector('input[name="uk_id[]"]')?.getAttribute("value") : undefined;
      }
      if (!uid || !/^[1-9]\d*$/.test(uid)) throw new GglCallError("GoGetLinks anchor error: save not confirmed", "not_applied");
      await saveField(uid, "unckor[]");
      if (!hasAnchor(await readAnchors())) {
        throw new GglCallError("GoGetLinks anchor error: save not confirmed", "not_applied");
      }
    }
  } catch (err) {
    if (err instanceof GglAuthError || err instanceof GglCallError) throw err;
    throw new GglCallError("GoGetLinks anchor error: save not confirmed", "not_applied");
  }

  return { status: "applied", data: { campaignId, targetUrl, anchor } };
}

function looksLikeGglLoginHtml(raw: string, url?: string): boolean {
  if (url && /\/user\/signIn/i.test(url)) return true;
  return /<form[^>]*(?:signIn|login)|name=["']password["']|\/user\/signIn/i.test(raw);
}

/**
 * GoGetLinks closes a campaign after 30 days without activity. Its "Открыть кампанию" button
 * posts the selected ids to `/campaigns`; the same endpoint closes from the open tab, so we post
 * only while the campaign is listed on the closed tab and then verify it moved to the open tab.
 */
export async function reopenClosedGglCampaign(
  campaignId: number,
  fetchImpl: typeof fetch = createGglFetch(),
): Promise<"open" | "reopened" | "failed"> {
  if (!Number.isSafeInteger(campaignId) || campaignId <= 0) return "failed";
  const cookieHeader = buildCookieHeader(loadLocalSession());
  const headers: Record<string, string> = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };
  const listedIds = async (path: string): Promise<{ closedTab: boolean; ids: string[] }> => {
    const res = await fetchImpl(`https://gogetlinks.net${path}`, { method: "GET", headers });
    const html = decodeModalResponseBuffer(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type") || "");
    if (looksLikeGglLoginHtml(html, res.url)) throw new GglAuthError("GoGetLinks session expired during campaign reopen");
    const closedTab = /CampaignsData\.closed\s*=\s*true/.test(html);
    const ids = parse(html).querySelectorAll('#campaignsForm input[name="comp_id[]"]').map(input => input.getAttribute("value") ?? "");
    return { closedTab, ids };
  };
  const id = String(campaignId);
  const closed = await listedIds("/campaigns/index/action/view_closed");
  if (!closed.closedTab) return "failed";
  if (!closed.ids.includes(id)) return "open";
  const res = await fetchImpl("https://gogetlinks.net/campaigns", {
    method: "POST",
    headers: {
      ...headers,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      accept: "application/json, text/javascript, */*; q=0.01",
      origin: "https://gogetlinks.net",
      referer: "https://gogetlinks.net/campaigns/index/action/view_closed",
    },
    body: new URLSearchParams({ "comp_id[]": id }).toString(),
    redirect: "manual",
  });
  if (!res.ok) return "failed";
  const opened = await listedIds("/campaigns");
  return !opened.closedTab && opened.ids.includes(id) ? "reopened" : "failed";
}

async function tryExecuteNativeUploadArticle(
  args: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ status: "applied"; data: Record<string, unknown> }> {
  const title = String(args.title ?? args.name ?? "").trim();
  let bodyHtml = String(args.bodyHtml ?? args.text ?? "").trim();
  const campaignId = String(args.campaignId ?? args.campaign_id ?? "").trim();
  const announcement = String(args.announcement ?? title).trim();
  const notConfirmed = "GoGetLinks не подтвердил сохранение статьи в «Мои статьи»";
  if (!title || !bodyHtml || !/^[1-9]\d*$/.test(campaignId)) {
    throw new GglCallError("GoGetLinks отклонил загрузку статьи", "not_applied");
  }
  const articleRoot = parse(bodyHtml);
  const articleAnchors = new Map<string, { targetUrl: string; anchor: string }>();
  let changed = false;
  for (const link of articleRoot.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href") ?? "";
    const path = resolvePublicSeoTargetPath(href);
    if (!isWesetupDomain(href) || !path || !link.text.trim()) {
      throw new GglIsolationError("Write rejected by isolation guard: invalid Wesetup article link");
    }
    const targetUrl = new URL(path, "https://wesetup.ru").href;
    const anchor = link.text.trim();
    articleAnchors.set(`${targetUrl}|${anchor}`, { targetUrl, anchor });
    if (href !== targetUrl) { link.setAttribute("href", targetUrl); changed = true; }
  }
  if (changed) bodyHtml = articleRoot.toString();
  const articleContent = { bodyHtml, ...(articleAnchors.size === 1 ? { targetUrl: [...articleAnchors.values()][0]!.targetUrl } : {}) };

  const cookies = loadLocalSession();
  const cookieHeader = buildCookieHeader(cookies);
  const headers: Record<string, string> = {
    "x-requested-with": "XMLHttpRequest",
    referer: "https://gogetlinks.net/articles",
    origin: "https://gogetlinks.net",
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    accept: "application/json, text/html, */*; q=0.01",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  const readResponse = async (res: Response): Promise<string> => {
    const location = res.headers.get("location");
    if (res.status === 401 || res.status === 403 || (location && /\/user\/signIn/i.test(location))) {
      throw new GglAuthError("GoGetLinks session expired during uploadArticle");
    }
    const raw = decodeModalResponseBuffer(
      new Uint8Array(await res.arrayBuffer()),
      res.headers.get("content-type") || "",
    );
    if (looksLikeGglLoginHtml(raw, res.url)) {
      throw new GglAuthError("GoGetLinks session expired during uploadArticle");
    }
    if (!res.ok) {
      throw new GglCallError(`GoGetLinks отклонил загрузку статьи (HTTP ${res.status})`, "not_applied");
    }
    return raw;
  };
  const normalizeTitle = (value: string) => value.replace(/\s+/g, " ").trim();
  const normalizeBody = (value: string) => value.replace(/\r\n/g, "\n").trim();
  const verifyArticle = async (id: number): Promise<number | null> => {
    const html = await readResponse(await fetchImpl(`https://gogetlinks.net/articles/article/id/${id}`, {
      method: "GET", headers,
    }));
    const form = parse(html, { blockTextElements: { script: true, noscript: true, style: true, pre: true, textarea: true } }).querySelector('form[action="/articles/save"]');
    const field = (name: string) => form?.querySelector(`[name="${name}"]`);
    const campaign = field("campaign_id");
    const text = field("text");
    const selectedCampaign = campaign?.querySelectorAll("option[selected]").filter(option => !option.hasAttribute("disabled")).at(-1)?.getAttribute("value") ?? campaign?.getAttribute("value");
    if (form && normalizeTitle(field("name")?.getAttribute("value") ?? "") !== normalizeTitle(title)) return null;
    if (field("id")?.getAttribute("value") !== String(id)) throw new GglCallError(notConfirmed, "not_applied");
    // Same title, other campaign or text: an earlier version (e.g. before the link was
    // re-pointed to a new slot target), not this upload.
    if (selectedCampaign !== campaignId || ![text?.rawText, text?.text].some(value =>
          value !== undefined && normalizeBody(value) === normalizeBody(bodyHtml))) {
      return null;
    }
    return id;
  };
  // The actual listing is loaded via AJAX and has edit links, not article_row_* IDs.
  const findSavedArticle = async (): Promise<number | null> => {
    const html = await readResponse(await fetchImpl("https://gogetlinks.net/articles/table", {
      method: "POST", headers,
      body: new URLSearchParams({ page: "1", inPage: "100", status: "", search: title, campaign: campaignId }).toString(),
    }));
    const ids = new Set<number>();
    for (const link of parse(html).querySelectorAll('a[href]')) {
      const match = /^\/articles\/article\/id\/([1-9]\d*)$/.exec(link.getAttribute("href") ?? "");
      const label = normalizeTitle(link.text);
      const truncated = /(?:\.{3}|…)$/.test(label) ? label.replace(/(?:\.{3}|…)$/, "").trimEnd() : null;
      if (match && (label === normalizeTitle(title) || (truncated && truncated.length >= 20 && normalizeTitle(title).startsWith(truncated)))) {
        const id = Number(match[1]);
        if (Number.isSafeInteger(id)) ids.add(id);
      }
    }
    if (ids.size > 5) {
      throw new GglCallError(notConfirmed, "not_applied");
    }
    // Long titles are truncated in the table: only the editor can confirm the full title/content.
    const confirmed: number[] = [];
    for (const id of ids) {
      const verified = await verifyArticle(id);
      if (verified) confirmed.push(verified);
    }
    if (confirmed.length > 1) throw new GglCallError(notConfirmed, "not_applied");
    return confirmed[0] ?? null;
  };

  try {
    const formHtml = await readResponse(await fetchImpl("https://gogetlinks.net/articles/article", {
      method: "GET", headers,
    }));
    const form = parse(formHtml).querySelectorAll("form").find(f => f.querySelector('[name="name"]') && f.querySelector('[name="text"]'));
    const action = new URL(form?.getAttribute("action") ?? "", "https://gogetlinks.net/articles/article");
    if (!form || action.origin !== "https://gogetlinks.net" || action.pathname !== "/articles/save" ||
        form.querySelector('[name="id"]')?.getAttribute("value")) {
      throw new GglCallError(notConfirmed, "not_applied");
    }
    if (!form.querySelectorAll('select[name="campaign_id"] option').some(o => o.getAttribute("value") === campaignId)) {
      // GoGetLinks lists only open campaigns here; it closes a campaign after 30 days without activity.
      throw new GglCallError("Кампания закрыта в GoGetLinks: откройте её в «Мои кампании» → «Закрытые» → «Открыть кампанию» и повторите загрузку", "not_applied");
    }
    // Reconcile an earlier successful save before any write (including after a lost response/relogin).
    let uploadedId = await findSavedArticle();
    if (uploadedId) return { status: "applied", data: { articleId: uploadedId, id: uploadedId, ...articleContent } };
    for (const [anchors] of articleAnchors) {
      await tryExecuteNativeAnchorUpsert({ campaignId, anchors }, fetchImpl);
    }

    const fields = new URLSearchParams();
    for (const input of form.querySelectorAll('input[type="hidden"][name]')) {
      if (!input.hasAttribute("disabled")) fields.append(input.getAttribute("name")!, input.getAttribute("value") ?? "");
    }
    for (const [name, value] of Object.entries({
      id: "", name: title, campaign_id: campaignId, text: bodyHtml, announcement,
      meta_title: String(args.metaTitle ?? title), meta_description: String(args.metaDescription ?? announcement),
      meta_keywords: String(args.metaKeywords ?? ""),
    })) fields.set(name, value);

    const raw = await readResponse(await fetchImpl(action.href, {
      method: "POST", headers: { ...headers, referer: "https://gogetlinks.net/articles/article" },
      body: fields.toString(), redirect: "manual",
    }));
    let result: Record<string, unknown>;
    try {
      result = JSON.parse(raw);
    } catch {
      throw new GglCallError(notConfirmed, "not_applied");
    }
    const data = result?.data && typeof result.data === "object" ? result.data as Record<string, unknown> : null;
    if (result?.success !== true || result.error || data?.error) {
      throw new GglCallError(String(result?.error || data?.error || result?.message || "GoGetLinks отклонил загрузку статьи"), "not_applied");
    }
    uploadedId = await findSavedArticle();
    if (!uploadedId) throw new GglCallError(notConfirmed, "not_applied");
    return { status: "applied", data: { articleId: uploadedId, id: uploadedId, ...articleContent } };
  } catch (err) {
    if (err instanceof GglAuthError || err instanceof GglCallError) throw err;
    throw new GglCallError(
      err instanceof Error ? err.message : "Ошибка сети при загрузке статьи в GoGetLinks",
      "not_applied",
    );
  }
}

async function tryExecuteNativeSubmitLinkOrder(
  args: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ status: "applied"; data: Record<string, unknown> }> {
  const campaignId = String(args.campaignId ?? args.comp_id ?? "").trim();
  const donorSiteId = String(args.donorSiteId ?? args.siteId ?? "").trim();
  const targetUrl = String(args.targetUrl ?? "").trim();
  const anchor = String(args.anchor ?? "").trim();
  const articleId = args.articleId ? String(args.articleId).trim() : "";
  const domain = String(args.donorDomain ?? "").toLowerCase().replace(/^www\./, "");
  const format = String(args.placementFormat ?? (articleId ? "article" : ""));
  const maxPriceRub = Number(args.maxPriceRub);
  const targetPath = resolvePublicSeoTargetPath(targetUrl);
  const canonicalTarget = targetPath ? new URL(targetPath, "https://wesetup.ru").href : null;
  if (!/^[1-9]\d*$/.test(campaignId) || !/^[1-9]\d*$/.test(donorSiteId) || !domain ||
      !isWesetupDomain(targetUrl) || !canonicalTarget || !anchor || !Number.isFinite(maxPriceRub) || maxPriceRub <= 0 ||
      !["article", "note", "context"].includes(format) || (format === "article" && !/^[1-9]\d*$/.test(articleId))) {
    throw new GglCallError("GoGetLinks отклонил заявку", "not_applied");
  }

  const cookies = loadLocalSession();
  const cookieHeader = buildCookieHeader(cookies);
  const headers: Record<string, string> = {
    "x-requested-with": "XMLHttpRequest",
    referer: "https://gogetlinks.net/searchSites",
    origin: "https://gogetlinks.net",
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    accept: "application/json, text/html, */*; q=0.01",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  const text = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const read = async (path: string, fields?: URLSearchParams) => {
    const requestHeaders = { ...headers };
    if (!fields) {
      // Full review pages redirect empty tabs; XHR navigation instead produces HTTP 500.
      delete requestHeaders["x-requested-with"];
      delete requestHeaders["content-type"];
      delete requestHeaders.origin;
      requestHeaders.accept = "text/html,application/xhtml+xml,*/*;q=0.8";
    }
    const res = await fetchImpl(`https://gogetlinks.net${path}`, {
      method: fields ? "POST" : "GET", headers: requestHeaders, body: fields?.toString(), redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 401 || res.status === 403 || /\/user\/signIn/i.test(res.headers.get("location") || "")) {
      throw new GglAuthError("GoGetLinks session expired during submitLinkOrder");
    }
    const type = res.headers.get("content-type") || "";
    const bytes = new Uint8Array(await res.arrayBuffer());
    const raw = /json/i.test(type) && !/charset=/i.test(type) ? new TextDecoder("utf-8").decode(bytes) : decodeModalResponseBuffer(bytes, type);
    if (looksLikeGglLoginHtml(raw, res.url)) {
      throw new GglAuthError("GoGetLinks session expired during submitLinkOrder");
    }
    if (!res.ok) throw new GglCallError(`GoGetLinks отклонил заявку (HTTP ${res.status})`, paidRequestStarted ? "http" : "not_applied");
    return raw;
  };
  const json = (raw: string) => {
    let result: Record<string, unknown>;
    try { result = JSON.parse(raw); } catch { throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed"); }
    if (result?.success !== true) {
      const data = result?.data as Record<string, unknown> | string | null;
      throw new GglCallError(String(result?.error || (typeof data === "object" ? data?.error : data) || "GoGetLinks отклонил заявку"), "not_applied");
    }
    return result;
  };
  const verifyArticle = async () => {
    const editor = parse(await read(`/articles/article/id/${articleId}`), { blockTextElements: { textarea: true, script: true, style: true, pre: true, noscript: true } });
    const form = editor.querySelector('form[action="/articles/save"]');
    const campaign = form?.querySelector('select[name="campaign_id"] option[value="' + campaignId + '"][selected]:not([disabled])');
    const body = form?.querySelector('textarea[name="text"]');
    const matchesLink = [body?.rawText, body?.text].some(value => value && parse(value).querySelectorAll("a[href]").some(a =>
      a.getAttribute("href") === canonicalTarget && text(a.text) === text(anchor)));
    if (!campaign || form?.querySelector('input[name="id"]')?.getAttribute("value") !== articleId || !matchesLink) {
      throw new GglCallError(
        !matchesLink
          ? `Статья #${articleId} в GoGetLinks ссылается не на ${canonicalTarget} с анкором «${anchor}» — заявку не отправляем`
          : `Статья #${articleId} в GoGetLinks не привязана к этой кампании — заявку не отправляем`,
        "not_applied",
      );
    }
  };
  const findOrder = async (): Promise<{ reviewId: number; priceRub: number } | null> => {
    // Before buying, a different request on this donor is a clear refusal, not an unknown outcome.
    const otherRequest = () => paidRequestStarted
      ? new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed")
      : new GglCallError(`В GoGetLinks уже есть другая заявка на ${domain} в этой кампании — вторую на ту же площадку не отправляем`, "not_applied");
    const found = new Map<number, number>();
    for (const tab of ["propocal", "index", "paid"]) {
      const html = await read(`/reviews/${tab}/in_comp_id/${campaignId}`);
      const root = parse(html);
      if (!root.querySelector("#table_content, #table-content, .js-table-reviews")) {
        throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed");
      }
      for (const row of root.querySelectorAll('tr[id^="col_row_"]')) {
        const site = row.querySelector('td[data-th="Сайт"]');
        const matchesDomain = site?.querySelectorAll("a[href]").some(a => {
          try { return new URL(a.getAttribute("href")!).hostname.replace(/^www\./, "") === domain; } catch { return false; }
        });
        if (!matchesDomain) continue;
        const target = row.querySelector('td[data-th="URL"]');
        const anchorCell = row.querySelector('td[data-th="Анкор"]');
        const rawTarget = target?.querySelector("a[href]")?.getAttribute("href") ?? text(target?.text);
        const path = resolvePublicSeoTargetPath(rawTarget);
        const id = Number(row.id.replace("col_row_", ""));
        if ((target && (!isWesetupDomain(rawTarget) || !path || new URL(path, "https://wesetup.ru").href !== canonicalTarget)) ||
            (anchorCell && text(anchorCell.text) !== text(anchor)) || !Number.isSafeInteger(id) || id <= 0) {
          throw otherRequest();
        }
        const linkedArticle = /\/articles\/review\/articleId\/(\d+)/.exec(row.outerHTML)?.[1];
        if (articleId && linkedArticle !== articleId) throw otherRequest();
        if (!target || !anchorCell) {
          // Outgoing proposals omit URL/anchor columns; the exact campaign/article proves them.
          const matchesCampaign = row.querySelectorAll("a[href]").some(a => a.getAttribute("href") === `/campaign/index/id/${campaignId}`);
          if (format !== "article" || !articleId || !matchesCampaign) throw otherRequest();
          await verifyArticle();
        }
        found.set(id, parseRubAmount(row.querySelector('td[data-th="Цена"]')?.text));
      }
    }
    if (found.size > 1) throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed");
    const entry = [...found][0];
    return entry ? { reviewId: entry[0], priceRub: entry[1] } : null;
  };
  const resultFor = (order: { reviewId: number; priceRub: number }) => ({ status: "applied" as const, data: { ...order, id: order.reviewId } });
  const readBasket = async () => {
    const html = await read("/searchSites/basket", new URLSearchParams({ campId: campaignId }));
    const raw = /BasketData\.basketInfo\s*=\s*([^;]+);/.exec(html)?.[1];
    if (!raw) throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed");
    const info = JSON.parse(raw) as { campId?: number; count?: number; price?: number; source?: { siteId: string; price: number }[] } | unknown[];
    if (Array.isArray(info) && info.length === 0) return { count: 0, price: 0, html };
    if (Array.isArray(info) || String(info.campId) !== campaignId || Number(info.count) !== 1 ||
        info.source?.length !== 1 || String(info.source[0].siteId) !== donorSiteId || !Number.isFinite(Number(info.price))) {
      throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "not_applied");
    }
    const row = parse(html).querySelector(`tr[data-site-id="${donorSiteId}"]`);
    if (!row?.querySelectorAll("a[href]").some(a => {
      try { return new URL(a.getAttribute("href")!).hostname.replace(/^www\./, "") === domain; } catch { return false; }
    })) throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "not_applied");
    return { count: 1, price: Number(info.price), html };
  };
  let paidRequestStarted = false;
  try {
    const existing = await findOrder();
    if (existing) return resultFor(existing);
    const catalog = await read("/searchSites");
    for (const [key, path] of Object.entries({ basketAddUrl: "/searchSites/basket/action/add", basketUrl: "/searchSites/basket", buyUrl: "/searchSites/buy" })) {
      const quoted = new RegExp(`SearchSitesData\\.${key}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(catalog)?.[1];
      if (!quoted || JSON.parse(quoted) !== path) throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed");
    }
    const types = /SearchSitesData\.typesReview\s*=\s*([^;]+);/.exec(catalog)?.[1];
    const typeReview = types ? (JSON.parse(types) as Record<string, number>)[format === "article" ? "paper" : format === "note" ? "post" : "link"] : undefined;
    if (!Number.isSafeInteger(typeReview)) throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "changed");
    if (articleId) {
      await verifyArticle();
    }
    await readBasket(); // Refuse to alter a basket containing another donor or multiple items.
    await tryExecuteNativeAnchorUpsert({ campaignId, anchors: `${canonicalTarget}|${anchor}` }, fetchImpl);
    const anchors = parse(await read(`/unchors/index/comp_id/${campaignId}`)).querySelectorAll("tr").filter(row =>
      row.querySelector('input[name="url[]"]')?.getAttribute("value") === canonicalTarget && row.querySelector('input[name="unckor[]"]')?.getAttribute("value") === anchor);
    const anchorId = anchors.length === 1 ? anchors[0]!.querySelector('input[name="uk_id[]"]')?.getAttribute("value") : undefined;
    if (!anchorId) throw new GglCallError("GoGetLinks отклонил заявку", "not_applied");
    json(await read("/searchSites/basket/action/add", new URLSearchParams({
      "data[0][siteId]": donorSiteId, "data[0][anchorId]": anchorId, "data[0][typeReview]": String(typeReview),
      "data[0][articleId]": articleId || "0", campId: campaignId, type_search_engine: "", search_type: "", isReportRecommended: "false",
    })));
    const basket = await readBasket();
    if (basket.count !== 1 || basket.price <= 0 || basket.price > maxPriceRub) throw new GglCallError("GoGetLinks отклонил заявку", "not_applied");
    paidRequestStarted = true;
    json(await read("/searchSites/buy", new URLSearchParams({ campId: campaignId, typeOpenComp: "0" })));
    const confirmed = await findOrder();
    if (confirmed) return resultFor({ ...confirmed, priceRub: confirmed.priceRub > 0 ? confirmed.priceRub : basket.price });
    throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "may_have_applied");
  } catch (error) {
    if (!paidRequestStarted) {
      if (error instanceof GglAuthError || error instanceof GglIsolationError) throw error;
      throw new GglCallError(error instanceof Error ? error.message : "GoGetLinks не подтвердил отправку заявки", "not_applied");
    }
    if (error instanceof GglCallError && error.gglClass === "not_applied") throw error;
    // Never auto-relogin/repeat a paid request after transport loss or an unconfirmed response.
    try { const confirmed = await findOrder(); if (confirmed) return resultFor(confirmed); } catch { /* Leave reconciliation to sync. */ }
    throw new GglCallError("GoGetLinks не подтвердил отправку заявки", "may_have_applied");
  }
}

const PLACEMENT_ACCEPT_CONFIRM_DELAYS_MS = [0, 2_000, 3_000, 5_000, 8_000];

async function executeNativePlacementReview(args: Record<string,unknown>, fetchImpl: typeof fetch) {
  const campaign = String(args.campaignId || ""), review = String(args.reviewId || ""), action = String(args.action || "");
  const publication = String(args.publishedUrl || ""), domain = String(args.donorDomain || "").replace(/^www\./,"").toLowerCase();
  if (!/^[1-9]\d*$/.test(campaign) || !/^[1-9]\d*$/.test(review) || !["accept","request_revision"].includes(action) || !domain || !publication || (action === "request_revision" && String(args.comment || "").trim().length < 5)) throw new GglCallError("invalid_state","not_applied");
  let started = false;
  const read = async (path: string, fields?: URLSearchParams) => {
    const response = await fetchImpl(`https://gogetlinks.net${path}`,{ method: fields ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(20000), headers: {
      cookie: buildCookieHeader(loadLocalSession()), referer: `https://gogetlinks.net/reviews/index/in_comp_id/${campaign}`,
      ...(fields ? { "x-requested-with": "XMLHttpRequest", "content-type": "application/x-www-form-urlencoded; charset=UTF-8" } : {}),
    }, body: fields?.toString() });
    if ([401,403].includes(response.status) || /\/user\/signIn/i.test(response.headers.get("location") || "")) throw new GglAuthError("GoGetLinks session expired");
    const contentType = response.headers.get("content-type") || "";
    const bytes = new Uint8Array(await response.arrayBuffer());
    const html = /json/i.test(contentType) && !/charset=/i.test(contentType) ? new TextDecoder("utf-8").decode(bytes) : decodeModalResponseBuffer(bytes,contentType);
    if (looksLikeGglLoginHtml(html,response.url)) throw new GglAuthError("GoGetLinks session expired");
    if (!response.ok) throw new GglCallError("review_unconfirmed",started ? "may_have_applied" : "not_applied");
    return html;
  };
  const rowMatches = (html: string) => {
    const root = parse(html);
    if (!root.querySelector("#table_content")) throw new GglCallError("review_unconfirmed","changed");
    const row = root.querySelector(`#col_row_${review}`);
    if (!row) return false;
    const links = row.querySelectorAll("a[href]").map(a=>a.getAttribute("href"));
    if (!links.includes(`/campaign/index/id/${campaign}`) || !links.includes(publication) || !links.some(href=>{ try { return new URL(href!).hostname.replace(/^www\./,"") === domain; } catch { return false; } })) throw new GglCallError("review_unconfirmed","changed");
    return true;
  };
  const paid = async () => rowMatches(await read(`/reviews/paid/in_comp_id/${campaign}`));
  // GGL moves an accepted review to the paid tab a few seconds after answering success.
  const confirmDelays = Array.isArray(args.confirmDelaysMs) ? args.confirmDelaysMs.map(Number) : PLACEMENT_ACCEPT_CONFIRM_DELAYS_MS;
  const paidWithin = async () => {
    for (const delay of confirmDelays) {
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      if (await paid()) return true;
    }
    return false;
  };
  try {
    if (action === "accept" && await paid()) return { status: "applied" as const, data: { reviewId: Number(review), confirmedStatus: "paid" } };
    const current = await read(`/reviews/index/in_comp_id/${campaign}`);
    if (!rowMatches(current)) throw new GglCallError("invalid_state","not_applied");
    if (args.reconcileOnly) throw new GglCallError("review_unconfirmed","may_have_applied");
    const advertised = (name: string, expected: string) => {
      const literal = new RegExp(`ReviewsData\\.${name}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(current)?.[1];
      if (!literal || JSON.parse(literal) !== expected) throw new GglCallError("review_unconfirmed","not_applied");
    };
    let path: string, fields: URLSearchParams;
    if (action === "accept") {
      path = "/reviewsIndex/accept"; advertised("indexFormActionUrl",path);
      const form = parse(current).querySelector("form#table_form_id");
      if (!form?.querySelector(`input[name="curr_list[]"][value="${review}"]`) || !form.querySelector('input[name="check_run"]')) throw new GglCallError("review_unconfirmed","not_applied");
      fields = new URLSearchParams();
      for (const hidden of form.querySelectorAll('input[type="hidden"][name]')) {
        const name = hidden.getAttribute("name")!;
        if (!["check_run","curr_list[]","total_check"].includes(name)) fields.append(name,hidden.getAttribute("value") || "");
      }
      fields.set("check_run","1"); fields.append("curr_list[]",review);
    } else {
      path = "/reviewsIndex/needEdit"; advertised("needEditUrl",path);
      fields = new URLSearchParams({ end_id: review, add_to_text: String(args.comment).trim() });
    }
    started = true;
    let result: { success?: boolean };
    try { result = JSON.parse(await read(path,fields)); } catch(error) { if (error instanceof GglCallError || error instanceof GglAuthError) throw error; throw new GglCallError("review_unconfirmed","may_have_applied"); }
    if (result?.success !== true) throw new GglCallError("review_unconfirmed","not_applied");
    if (action === "accept" ? await paidWithin() : !rowMatches(await read(`/reviews/index/in_comp_id/${campaign}`))) return { status: "applied" as const, data: { reviewId: Number(review), confirmedStatus: action === "accept" ? "paid" : "in_progress" } };
    throw new GglCallError("review_unconfirmed","may_have_applied");
  } catch(error) {
    if (!started) {
      if (error instanceof GglCallError && error.gglClass === "changed") throw new GglCallError("review_unconfirmed", args.reconcileOnly ? "may_have_applied" : "not_applied");
      throw error;
    }
    if (error instanceof GglCallError && error.gglClass === "not_applied") throw error;
    if (action === "accept") { try { if (await paid()) return { status: "applied" as const, data: { reviewId: Number(review), confirmedStatus: "paid" } }; } catch { /* No write replay. */ } }
    throw new GglCallError("review_unconfirmed","may_have_applied");
  }
}

/**
 * Execute a write operation against GoGetLinks via api-anything.
 * Strict isolation guard: throws GglIsolationError before touching network if campaignId or siteUrl
 * does not belong to wesetup.ru.
 */
export async function callGglWrite<T = unknown>(input: {
  opName: string;
  args: Record<string, unknown>;
  idempotencyKey: string;
  campaignIdForGuard?: string;
  prismaClient?: unknown;
  fetchImpl?: typeof fetch;
}): Promise<{ status: "applied" | "accepted" | "may_have_applied"; data: T }> {
  // 1. ISOLATION GUARD: Must be verified BEFORE touching network
  // A. Check siteUrl for campaign creation or update
  if (
    input.opName === "createOrUpdateCampaign" ||
    input.args?.siteUrl !== undefined ||
    input.args?.URL !== undefined
  ) {
    const targetSiteUrl = String(input.args?.siteUrl ?? input.args?.URL ?? "");
    if (!isWesetupDomain(targetSiteUrl)) {
      throw new GglIsolationError(
        `Write rejected by isolation guard: target siteUrl "${targetSiteUrl}" is not wesetup.ru`,
      );
    }
  }

  // B. Check campaignId isolation if present in campaignIdForGuard, args.campaignId, or args.comp_id
  const candidateCampaignId =
    input.campaignIdForGuard ??
    (input.args?.campaignId as string | number | undefined) ??
    (input.args?.campaign_id as string | number | undefined) ??
    (input.args?.comp_id as string | number | undefined);

  if (
    candidateCampaignId !== undefined &&
    candidateCampaignId !== null &&
    String(candidateCampaignId).trim() !== ""
  ) {
    const compIdStr = String(candidateCampaignId).trim();
    const gglCompId = Number(compIdStr);
    let campaign: { isWesetup?: boolean } | null = null;
    try {
      const client = resolveClient(input.prismaClient);
      campaign = await client.gglCampaign.findFirst({
        where: {
          OR: [
            { id: compIdStr },
            ...(Number.isFinite(gglCompId) && gglCompId > 0 ? [{ gglCampaignId: gglCompId }] : []),
          ],
        },
      });
    } catch (err: unknown) {
      if (err instanceof GglIsolationError) throw err;
      const errMsg = err instanceof Error ? err.message : String(err);
      throw new GglIsolationError(
        `Write rejected by isolation guard: unable to verify campaign "${compIdStr}": ${errMsg}`,
      );
    }

    assertCampaignIsolation(campaign, compIdStr);
  }

  initApiAnythingHome();
  await syncSessionFromDb(input.prismaClient);

  return enqueueGgl(async () => {
    const baseFetch = input.fetchImpl || getFetchImpl() || fetch;
    const fetchImpl = createGglFetch(baseFetch);

    // Real GoGetLinks campaign creation requires the 5-step modal token + anchor flow
    if (input.opName === "createOrUpdateCampaign" && !candidateCampaignId) {
      try {
        const modalCreated = await tryExecuteModalCampaignCreate(input.args, fetchImpl);
        if (modalCreated) {
          return { status: modalCreated.status, data: modalCreated.data as T };
        }
      } catch (err) {
        if (err instanceof GglAuthError) {
          const relogged = await attemptRelogin({
            prismaClient: input.prismaClient,
            fetchImpl: input.fetchImpl,
          });
          if (relogged) {
            const retried = await tryExecuteModalCampaignCreate(input.args, fetchImpl);
            if (retried) {
              return { status: retried.status, data: retried.data as T };
            }
          }
        }
        throw err;
      }
    }

    const runNativeWithRelogin = async <R>(
      fn: () => Promise<R | null>,
    ): Promise<R | null> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof GglAuthError) {
          const relogged = await attemptRelogin({
            prismaClient: input.prismaClient,
            fetchImpl: input.fetchImpl,
          });
          if (relogged) {
            return await fn();
          }
        }
        throw err;
      }
    };

    if (input.opName === "upsertCampaignAnchors") {
      const anchorResult = await runNativeWithRelogin(() =>
        tryExecuteNativeAnchorUpsert(input.args, fetchImpl),
      );
      if (anchorResult) {
        return { status: anchorResult.status, data: anchorResult.data as T };
      }
    }

    if (input.opName === "reviewPlacementAction") {
      const result = await runNativeWithRelogin(()=>executeNativePlacementReview(input.args,fetchImpl));
      if (result) return { status: result.status, data: result.data as T };
    }

    if (input.opName === "uploadArticle") {
      const uploadResult = await runNativeWithRelogin(() =>
        tryExecuteNativeUploadArticle(input.args, fetchImpl),
      );
      if (uploadResult) {
        return { status: uploadResult.status, data: uploadResult.data as T };
      }
    }

    if (input.opName === "submitLinkOrder") {
      const orderResult = await runNativeWithRelogin(() =>
        tryExecuteNativeSubmitLinkOrder(input.args, fetchImpl),
      );
      if (orderResult) {
        return { status: orderResult.status, data: orderResult.data as T };
      }
    }

    let result = await call("gogetlinks", input.opName, input.args, {
      allowWrites: true,
      idempotencyKey: input.idempotencyKey,
      maxTier: 1,
      minIntervalMs: MIN_INTERVAL_MS,
      fetchImpl,
    });

    // If auth failed, attempt auto-relogin once
    if (result.class === "auth" || (!result.ok && result.reason?.includes("login"))) {
      const relogged = await attemptRelogin({
        prismaClient: input.prismaClient,
        fetchImpl: input.fetchImpl,
      });
      if (relogged) {
        result = await call("gogetlinks", input.opName, input.args, {
          allowWrites: true,
          again: true,
          idempotencyKey: input.idempotencyKey,
          maxTier: 1,
          minIntervalMs: MIN_INTERVAL_MS,
          fetchImpl,
        });
      }
    }

    if (!result.ok) {
      throw new GglCallError(
        result.reason || `GoGetLinks write operation "${input.opName}" failed (${result.class})`,
        result.class,
      );
    }

    const localCookies = loadLocalSession();
    if (localCookies.length > 0) {
      await persistSessionToDb(localCookies, input.prismaClient);
    }

    let status: "applied" | "accepted" | "may_have_applied" = "may_have_applied";
    if (result.write === "applied") {
      status = "applied";
    } else if (result.write === "accepted" || result.ok) {
      status = "accepted";
    }

    return {
      status,
      data: result.data as T,
    };
  });
}

/**
 * Permanently selects a `wesetup.ru` campaign as the active overall campaign inside GoGetLinks'
 * personal cabinet (`POST /campaigns/setOverallCampaignId`), guarded by campaign isolation.
 */
export async function pinGglOverallCampaign(
  gglCampaignId: number,
  opts?: {
    prismaClient?: unknown;
    fetchImpl?: typeof fetch;
    idempotencyKey?: string;
  },
): Promise<void> {
  if (!Number.isFinite(gglCampaignId) || gglCampaignId <= 0) return;
  await callGglWrite({
    opName: "setOverallCampaign",
    args: { campaignId: String(gglCampaignId) },
    campaignIdForGuard: String(gglCampaignId),
    idempotencyKey:
      opts?.idempotencyKey ?? `pin-overall-${gglCampaignId}-${Math.floor(Date.now() / 10_000)}`,
    prismaClient: opts?.prismaClient,
    fetchImpl: opts?.fetchImpl,
  });
}
