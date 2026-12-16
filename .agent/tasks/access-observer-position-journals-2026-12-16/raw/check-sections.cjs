const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = "http://localhost:3000";
const RAW = "/home/user/HASSR-Online/.agent/tasks/access-observer-position-journals-2026-12-16/raw";
const results = {};

async function login(browser, email) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1, locale: "ru-RU" });
  const csrf = await (await context.request.get(`${BASE}/api/auth/csrf`)).json();
  const res = await context.request.post(`${BASE}/api/auth/callback/credentials`, {
    form: { csrfToken: csrf.csrfToken, email, password: "check-pass-1", json: "true", callbackUrl: `${BASE}/journals` },
    maxRedirects: 0,
  });
  const session = await (await context.request.get(`${BASE}/api/auth/session`)).json();
  results[`login:${email}`] = { status: res.status(), sessionRole: session?.user?.role ?? null, preset: session?.user?.permissionPreset ?? null };
  return context;
}

async function shot(page, url, name, { wait = 2500, fullPage = false } = {}) {
  const res = await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: 240000 });
  await page.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(RAW, `${name}.png`), fullPage });
  return { status: res ? res.status() : null, finalUrl: page.url().replace(BASE, "") };
}

async function api(page, method, url, body) {
  return page.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
    let json = null;
    try { json = await r.json(); } catch {}
    return { status: r.status, json };
  }, [method, url, body]);
}
(async () => {
  const browser = await chromium.launch();
  try {
    const manager = await login(browser, "manager@check.local");
    const mp = await manager.newPage();
    await mp.goto(`${BASE}/settings/users?edit=u-observer`, { waitUntil: "domcontentloaded", timeout: 240000 });
    await mp.waitForSelector('[role="dialog"]', { timeout: 60000 });
    await mp.getByRole("button", { name: "Добавить доступ" }).click();
    await mp.waitForTimeout(3000);
    const block = mp.getByText("Разделы, которые видит").first();
    await block.scrollIntoViewIfNeeded();
    await mp.waitForTimeout(800);
    await mp.screenshot({ path: path.join(RAW, "14b-access-window-observer-sections.png") });
    const dlg = (await mp.locator('[role="dialog"]').last().textContent()) ?? "";
    results.accessWindowHasRole = /Роль/i.test(dlg);
    results.accessWindowHasSections = dlg.includes("Разделы, которые видит");
    results.accessWindowHasAsRole = dlg.includes("Как у роли");
  } finally {
    await browser.close();
    const file = path.join(RAW, "local-check.json");
    const all = JSON.parse(fs.readFileSync(file, "utf8"));
    Object.assign(all, results);
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
    console.log(JSON.stringify(results, null, 2));
  }
})();
