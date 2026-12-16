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
async function darkContext(browser, email) {
  const ctx = await login(browser, email);
  await ctx.addInitScript(() => {
    localStorage.setItem("wesetup-theme-mode", "dark");
    localStorage.setItem("wesetup-app-theme", "dark");
    localStorage.setItem("wesetup-theme-auto-schedule", "0");
  });
  return ctx;
}

(async () => {
  const browser = await chromium.launch();
  try {
    // Access window with «Наблюдатель» (light).
    const manager = await login(browser, "manager@check.local");
    const mp = await manager.newPage();
    try {
      await mp.goto(`${BASE}/settings/users?edit=u-observer`, { waitUntil: "domcontentloaded", timeout: 240000 });
      await mp.waitForSelector('[role="dialog"]', { timeout: 60000 });
      await mp.getByRole("button", { name: "Добавить доступ" }).click();
      await mp.waitForTimeout(3000);
      await mp.screenshot({ path: path.join(RAW, "14-access-window-observer.png") });
      const dlg = await mp.locator('[role="dialog"]').last().innerText();
      results.accessWindowHasRole = dlg.includes("Роль");
      results.accessWindowHasObserver = dlg.includes("Наблюдатель");
      results.accessWindowHasSections = dlg.includes("Разделы, которые видит");
      results.accessWindowRawKey = /staffManagement\.|settingsUi\./.test(dlg);
    } catch (e) { results.accessWindowError = String(e).slice(0, 300); }

    // Dark theme: position window with auto on, role-presets card, observer strip.
    const dark = await darkContext(browser, "manager@check.local");
    const dp = await dark.newPage();
    try {
      await dp.goto(`${BASE}/settings/positions`, { waitUntil: "domcontentloaded", timeout: 240000 });
      await dp.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});
      await dp.getByRole("button", { name: "Изменить должность: Официант" }).click();
      await dp.waitForSelector('[role="dialog"]', { timeout: 30000 });
      await dp.waitForTimeout(1500);
      results.darkThemeAttr = await dp.evaluate(() => document.querySelector(".app-shell")?.getAttribute("data-app-theme") ?? null);
      await dp.screenshot({ path: path.join(RAW, "15-dark-position-window-auto.png") });
      await dp.keyboard.press("Escape");
      await shot(dp, "/settings/role-presets", "16-dark-role-presets", { fullPage: true });
    } catch (e) { results.darkError = String(e).slice(0, 300); }
    const darkObs = await darkContext(browser, "observer@check.local");
    const op = await darkObs.newPage();
    await shot(op, "/journals", "17-dark-observer-journals");
  } finally {
    await browser.close();
    const file = path.join(RAW, "local-check.json");
    const all = JSON.parse(fs.readFileSync(file, "utf8"));
    Object.assign(all, results);
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
    console.log(JSON.stringify(results, null, 2));
  }
})();
