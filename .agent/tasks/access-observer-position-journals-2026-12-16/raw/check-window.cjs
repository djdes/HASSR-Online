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
async function openPosition(page, name) {
  await page.goto(`${BASE}/settings/positions`, { waitUntil: "domcontentloaded", timeout: 240000 });
  await page.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});
  await page.getByRole("button", { name: `Изменить должность: ${name}` }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 30000 });
  await page.waitForTimeout(1500);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const manager = await login(browser, "manager@check.local");
    const mp = await manager.newPage();
    // «Повар»: configured list of two journals → auto off, two ticked.
    try {
      await openPosition(mp, "Повар");
      const auto = mp.locator('[data-testid="position-journals-auto"]');
      results.cookAutoInitial = await auto.getAttribute("data-state");
      results.cookPicked = await mp.locator('[data-testid="position-journals-picked"]').innerText().catch(() => null);
      await mp.screenshot({ path: path.join(RAW, "02-position-window-list.png") });
      await auto.click();
      await mp.waitForTimeout(800);
      results.cookAutoAfterClick = await auto.getAttribute("data-state");
      await mp.screenshot({ path: path.join(RAW, "03-position-window-auto-on.png") });
      await auto.click();
      await mp.waitForTimeout(800);
      results.cookAutoAfterSecondClick = await auto.getAttribute("data-state");
      results.cookPickedAfterOff = await mp.locator('[data-testid="position-journals-picked"]').innerText().catch(() => null);
      await mp.keyboard.press("Escape");
    } catch (e) { results.positionWindowError = String(e).slice(0, 300); }
    // «Официант»: never configured → opens with auto on (option «а»).
    try {
      await openPosition(mp, "Официант");
      results.waiterAutoInitial = await mp.locator('[data-testid="position-journals-auto"]').getAttribute("data-state");
      await mp.screenshot({ path: path.join(RAW, "04-position-window-legacy-auto.png") });
      await mp.keyboard.press("Escape");
    } catch (e) { results.waiterWindowError = String(e).slice(0, 300); }
  } finally {
    await browser.close();
    const file = path.join(RAW, "local-check.json");
    const all = JSON.parse(fs.readFileSync(file, "utf8"));
    delete all.positionWindowError; delete all.waiterWindowError;
    Object.assign(all, results);
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
    console.log(JSON.stringify(results, null, 2));
  }
})();
