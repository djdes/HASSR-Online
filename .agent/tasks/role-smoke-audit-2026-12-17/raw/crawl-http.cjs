/*
 * HTTP role crawl (local dev server only). For every seeded account: sign in with the credentials
 * provider, then GET every cabinet page (static routes + per-journal list and document pages +
 * a few dynamic ones), without following redirects, and classify the answer:
 *   ok | redirect | login | forbidden (forbidden() page) | notfound | error
 *
 * `next dev` (Turbopack) grows ~250 MB per compiled route and was OOM-killed at ~13 GB, so the
 * crawl goes route-group by route-group: each group of route templates is fetched for every
 * account, then the dev server is restarted when its RSS passes MAX_RSS_MB. JWT cookies survive
 * restarts (same NEXTAUTH_SECRET).
 *
 *   SEED=seed.json node crawl-http.cjs <out.json> [accountKey,...]
 */
const fs = require("node:fs");
const path = require("node:path");
const { execSync, spawn } = require("node:child_process");

const PORT = Number(process.env.PORT || 3005);
const BASE = `http://localhost:${PORT}`;
const seed = JSON.parse(fs.readFileSync(process.env.SEED, "utf8").trim().split("\n").pop());
const OUT = process.argv[2] || "crawl.json";
const ONLY = process.argv[3] ? process.argv[3].split(",") : null;
const CONC = Number(process.env.CONC || 3);
const GROUP = Number(process.env.GROUP || 18);
const MAX_RSS_MB = Number(process.env.MAX_RSS_MB || 7000);
const ROOT_DIR = path.resolve(__dirname, "../../../..");
const SERVER_DIR = process.env.SERVER_DIR || ROOT_DIR;
const DEV_LOG = process.env.DEV_LOG || "/tmp/claude-0/s/485736583375/scratchpad/dev.log";

function staticRoutes() {
  const out = [];
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        if (name.startsWith("@") || name.startsWith("[") || name.startsWith("(.")) continue;
        walk(full, name.startsWith("(") ? rel : `${rel}/${name}`);
      } else if (name === "page.tsx") {
        out.push(rel || "/");
      }
    }
  };
  walk(path.join(ROOT_DIR, "src/app/(dashboard)"), "");
  return [...new Set(out)].sort();
}

/** [{template, path}] for one account. */
function pagesFor(key) {
  const list = staticRoutes().map((p) => ({ template: p, path: p }));
  if (key.startsWith("net_")) {
    list.push({ template: "/journals/[code]", path: "/journals/hygiene" }, { template: "/journals/[code]", path: "/journals/cleaning" });
    for (const d of seed.netDocs) list.push({ template: "/journals/[code]/documents/[docId]", path: `/journals/${d.code}/documents/${d.id}` });
    list.push({ template: "/settings/users/[id]/access", path: "/settings/users/u-net_point_cook/access" });
    return list;
  }
  const FULL = new Set(["owner", "cook_list", "cook_personal", "observer", "control_group"]);
  const SAMPLE = new Set(["hygiene", "med_books", "fryer_oil", "cleaning", "incoming_control", "ccp_monitoring", "finished_product", "climate_control"]);
  const codes = Object.entries(seed.docs).filter(([code]) => FULL.has(key) || SAMPLE.has(code));
  for (const [code] of codes) list.push({ template: "/journals/[code]", path: `/journals/${code}` });
  for (const [code, id] of codes) list.push({ template: "/journals/[code]/documents/[docId]", path: `/journals/${code}/documents/${id}` });
  const dyn = [
    ["/settings/users/[id]/access", "/settings/users/u-cook_list/access"],
    ["/settings/users/[id]/access", "/settings/users/u-owner/access"],
    ["/reports/by-user/[id]", "/reports/by-user/u-cook_list"],
    ["/journals/[code]/guide", "/journals/hygiene/guide"],
    ["/journals/[code]/help", "/journals/hygiene/help"],
    ["/journals/[code]/new", "/journals/hygiene/new"],
    ["/journals/[code]/new", "/journals/cleaning/new"],
    ["/journals/[code]/new", "/journals/fryer_oil/new"],
    ["/mini", "/mini"],
    ["/mini/journals", "/mini/journals"],
    ["/mini/staff", "/mini/staff"],
    ["/mini/reports", "/mini/reports"],
    ["/mini/today", "/mini/today"],
    ["/mini/me", "/mini/me"],
    ["/root", "/root"],
    ["/root/organizations", "/root/organizations"],
    ["/root/team", "/root/team"],
  ];
  for (const [template, p] of dyn) list.push({ template, path: p });
  return list;
}

class Jar {
  constructor(init) { this.c = new Map(init || []); }
  add(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (/Max-Age=0|expires=Thu, 01 Jan 1970/i.test(raw) || value === "") this.c.delete(name);
      else this.c.set(name, value);
    }
  }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join("; "); }
}

async function login(email, password) {
  const jar = new Jar();
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  jar.add(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const body = new URLSearchParams({ csrfToken, email, password, json: "true", callbackUrl: `${BASE}/journals` });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header() },
    body,
    redirect: "manual",
  });
  jar.add(res);
  const sres = await fetch(`${BASE}/api/auth/session`, { headers: { cookie: jar.header() } });
  jar.add(sres);
  const session = await sres.json().catch(() => null);
  return { jar, status: res.status, location: res.headers.get("location"), session };
}

function classify(status, location, html) {
  if (status >= 300 && status < 400) {
    const loc = (location || "").replace(BASE, "");
    return { kind: loc.startsWith("/login") ? "login" : "redirect", loc };
  }
  if (status >= 500) return { kind: "error", loc: null };
  const redirect = html.match(/NEXT_REDIRECT;[a-z]+;([^;"\\]+);/);
  if (redirect) return { kind: redirect[1].startsWith("/login") ? "login" : "redirect", loc: redirect[1] };
  if (status === 403 || html.includes('data-access-denied="forbidden"') || html.includes("NEXT_HTTP_ERROR_FALLBACK;403")) return { kind: "forbidden", loc: null };
  if (status === 404 || html.includes('data-access-denied="not-found"') || html.includes("NEXT_HTTP_ERROR_FALLBACK;404") || />Такой страницы нет</.test(html)) return { kind: "notfound", loc: null };
  if (status === 401) return { kind: "unauthorized", loc: null };
  if (/data-dgst="(?!NEXT_)/.test(html)) return { kind: "error", loc: null };
  return { kind: "ok", loc: null };
}

function payloadHrefs(html) {
  const set = new Set();
  for (const re of [/href="(\/[a-z][^"#?]*)"/g, /\\?"href\\?":\\?"(\/[a-z][^"\\#?]*)/g]) {
    let m;
    while ((m = re.exec(html))) set.add(m[1]);
  }
  return [...set].filter((h) => !h.startsWith("/_next") && !h.startsWith("/api")).sort();
}

let restarting = null;
let fetchCount = 0;
async function memoryGuard() {
  if (restarting) return restarting;
  if (++fetchCount % 4 !== 0) return;
  const rss = serverRssMb();
  if (rss < MAX_RSS_MB) return;
  restarting = (async () => {
    console.log(`  watchdog restart (rss ${rss} MB)`);
    killServer();
    await new Promise((r) => setTimeout(r, 3000));
    await startServer();
  })().finally(() => { restarting = null; });
  return restarting;
}

async function getPage(jar, item) {
  await memoryGuard();
  const t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}${item.path}`, { headers: { cookie: jar.header(), accept: "text/html" }, redirect: "manual", signal: AbortSignal.timeout(300_000) });
      const html = res.status >= 300 && res.status < 400 ? "" : await res.text();
      const c = classify(res.status, res.headers.get("location"), html);
      const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || null;
      const digest = (html.match(/data-dgst="([^"]+)"/) || [])[1] || null;
      return {
        path: item.path,
        template: item.template,
        status: res.status,
        kind: c.kind,
        loc: c.loc,
        ms: Date.now() - t0,
        title,
        digest,
        observerStrip: html.includes("Режим наблюдателя"),
        hrefs: ["/journals", "/home", "/dashboard", "/settings", "/staff", "/reports"].includes(item.path) ? payloadHrefs(html) : undefined,
      };
    } catch (e) {
      if (attempt === 2) return { path: item.path, template: item.template, status: 0, kind: "fetch-error", loc: String(e).slice(0, 200), ms: Date.now() - t0 };
      await ensureServer();
    }
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

// ── dev server control ─────────────────────────────────────────────
function serverRssMb() {
  try {
    const out = execSync("ps -eo rss,args", { encoding: "utf8" });
    return Math.round(out.split("\n").filter((l) => /next-server|next dev/.test(l)).reduce((s, l) => s + Number(l.trim().split(/\s+/)[0] || 0), 0) / 1024);
  } catch { return 0; }
}
function killServer() {
  try { execSync(`pkill -f "next dev -p ${PORT}"`); } catch {}
  try { execSync("pkill -f next-server"); } catch {}
}
async function up() {
  try {
    const r = await fetch(`${BASE}/login`, { signal: AbortSignal.timeout(120_000) });
    return r.status === 200;
  } catch { return false; }
}
async function startServer() {
  const log = fs.openSync(DEV_LOG, "a");
  const child = spawn("npx", ["next", "dev", "-p", String(PORT)], { cwd: SERVER_DIR, detached: true, stdio: ["ignore", log, log], env: process.env });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    if (await up()) return;
  }
  throw new Error("dev server did not start");
}
async function ensureServer() {
  if (restarting) return restarting;
  if (await up()) return;
  killServer();
  await new Promise((r) => setTimeout(r, 2000));
  await startServer();
}
async function restartIfFat() {
  const rss = serverRssMb();
  if (rss < MAX_RSS_MB) return rss;
  console.log(`  restart dev server (rss ${rss} MB)`);
  killServer();
  await new Promise((r) => setTimeout(r, 3000));
  await startServer();
  return serverRssMb();
}

(async () => {
  const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
  const keys = ONLY || Object.keys(seed.accounts);
  await ensureServer();
  // Sign everyone in once.
  const jars = {};
  for (const key of keys) {
    const acc = seed.accounts[key];
    const l = await login(acc.email, seed.password);
    const prev = results[key] && results[key].pages ? results[key].pages : [];
    results[key] = {
      email: acc.email,
      dbRole: acc.role,
      login: { status: l.status, location: l.location },
      session: l.session && l.session.user ? { role: l.session.user.role, preset: l.session.user.permissionPreset, isRoot: l.session.user.isRoot, observerSections: l.session.user.observerSections ?? null, canManageSettings: l.session.user.canManageSettings ?? null, pointScope: l.session.user.pointScope ?? null, orgId: l.session.user.organizationId } : null,
      pages: prev,
    };
    if (results[key].session) jars[key] = l.jar;
    console.log(`login ${key}: ${results[key].session ? JSON.stringify(results[key].session) : `NO SESSION (${l.status} ${l.location})`}`);
  }
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));

  // Route templates in a stable order, grouped.
  const templates = [...new Set(Object.keys(jars).flatMap((k) => pagesFor(k).map((p) => p.template)))].sort();
  const done = new Set(Object.values(results).flatMap((r) => (r.pages || []).filter((p) => p.kind !== "fetch-error").map((p) => `${r.email}|${p.path}`)));
  for (let g = 0; g < templates.length; g += GROUP) {
    const group = new Set(templates.slice(g, g + GROUP));
    const t0 = Date.now();
    for (const key of Object.keys(jars)) {
      const items = pagesFor(key).filter((p) => group.has(p.template) && !done.has(`${results[key].email}|${p.path}`));
      if (items.length === 0) continue;
      const got = await pool(items, CONC, (item) => getPage(jars[key], item));
      const map = new Map(results[key].pages.map((p) => [p.path, p]));
      for (const p of got) map.set(p.path, p);
      results[key].pages = [...map.values()];
      fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
    const rss = await restartIfFat();
    console.log(`group ${g / GROUP + 1}/${Math.ceil(templates.length / GROUP)} (${[...group][0]} …) in ${Math.round((Date.now() - t0) / 1000)}s, rss ${rss} MB`);
  }
  console.log("done");
})();
