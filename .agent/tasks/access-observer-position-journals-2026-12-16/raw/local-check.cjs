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
    // ── Manager ──────────────────────────────────────────────
    const manager = await login(browser, "manager@check.local");
    const mp = await manager.newPage();
    await mp.goto(`${BASE}/journals`, { waitUntil: "domcontentloaded", timeout: 240000 });
    results.managerLegalAccept = await api(mp, "POST", "/api/legal/accept", { consent: true });
    results.positionsList = await shot(mp, "/settings/positions", "01-positions-list");
    results.positionsRowTexts = await mp.locator("body").innerText().then((t) =>
      t.split("\n").filter((line) => /журнал|авто/i.test(line)).slice(0, 12));
    // Edit «Повар»: the row opens the position window.
    try {
      await mp.getByText("Повар", { exact: true }).first().click();
      await mp.waitForSelector('[role="dialog"]', { timeout: 30000 });
      await mp.waitForTimeout(1500);
      await mp.screenshot({ path: path.join(RAW, "02-position-window-list.png") });
      const auto = mp.locator('[data-testid="position-journals-auto"]');
      results.cookAutoInitial = await auto.getAttribute("data-state");
      await auto.click();
      await mp.waitForTimeout(800);
      results.cookAutoAfterClick = await auto.getAttribute("data-state");
      await mp.screenshot({ path: path.join(RAW, "03-position-window-auto-on.png") });
      await mp.keyboard.press("Escape");
    } catch (e) { results.positionWindowError = String(e).slice(0, 300); }
    // «Официант» never configured → opens with auto on (option «а»).
    try {
      await mp.goto(`${BASE}/settings/positions`, { waitUntil: "domcontentloaded" });
      await mp.waitForTimeout(2000);
      await mp.getByText("Официант", { exact: true }).first().click();
      await mp.waitForSelector('[role="dialog"]', { timeout: 30000 });
      await mp.waitForTimeout(1200);
      results.waiterAutoInitial = await mp.locator('[data-testid="position-journals-auto"]').getAttribute("data-state");
      await mp.screenshot({ path: path.join(RAW, "04-position-window-legacy-auto.png") });
      await mp.keyboard.press("Escape");
    } catch (e) { results.waiterWindowError = String(e).slice(0, 300); }

    results.matrix = await shot(mp, "/settings/journals-by-position", "05-journals-by-position-matrix");
    results.rolePresets = await shot(mp, "/settings/role-presets", "06-role-presets-observer-card", { fullPage: true });
    results.access = await shot(mp, "/settings/access", "07-access-page");

    // API: position journals rules (AC16).
    results.apiWaiterOffNoCodes = await api(mp, "PATCH", "/api/positions/pos-waiter", { journalsAuto: false });
    results.apiCookAutoOn = await api(mp, "PUT", "/api/settings/positions/pos-cook/journals", { journalsAuto: true });
    results.apiCookBackToList = await api(mp, "PUT", "/api/settings/positions/pos-cook/journals", { journalsAuto: false, templateCodes: ["hygiene", "med_books"] });
    results.apiCookEmptyList = await api(mp, "PUT", "/api/settings/positions/pos-cook/journals", { templateCodes: [] });
    // Observer role grant via the access window API exists; reading the person is enough here.
    results.apiObserverAccess = await api(mp, "GET", "/api/users/u-observer/access");

    // ── Observer ─────────────────────────────────────────────
    const observer = await login(browser, "observer@check.local");
    const op = await observer.newPage();
    await op.goto(`${BASE}/journals`, { waitUntil: "domcontentloaded", timeout: 240000 });
    results.observerLegalAccept = await api(op, "POST", "/api/legal/accept", { consent: true });
    results.observerJournals = await shot(op, "/journals", "08-observer-journals-menu");
    results.observerDashboard = await shot(op, "/dashboard", "09-observer-dashboard");
    results.observerDeniedSection = await shot(op, "/settings/positions", "10-observer-denied-section");
    results.observerWrite = await api(op, "POST", "/api/positions", { name: "Тест", categoryKey: "staff" });
    results.observerOwnLocale = await api(op, "PATCH", "/api/profile/locale", { locale: "ru" });

    // ── Cook (position «Повар»: hygiene + med_books) ─────────
    const cook = await login(browser, "cook@check.local");
    const cp = await cook.newPage();
    results.cookAllowedDoc = await shot(cp, "/journals/hygiene/documents/doc-hygiene", "11-cook-hygiene-document");
    results.cookForeignJournalDoc = await shot(cp, "/journals/fryer_oil/documents/doc-fryer", "12-cook-fryer-document-not-found");
    results.cookMercury = await shot(cp, "/mercury", "13-cook-mercury-forbidden");
    results.cookInviteManager = await api(cp, "POST", "/api/users/invite", { name: "Тест", email: "x@check.local", role: "manager" });

    // ── Head chef: invite a manager → 403 (AC7) ──────────────
    // (created on the fly below by the manager)
    results.managerMakesHeadChef = await api(mp, "PUT", "/api/users/u-waiter", { role: "head_chef" });
    const headChef = await login(browser, "waiter@check.local");
    const hp = await headChef.newPage();
    await hp.goto(`${BASE}/settings/positions`, { waitUntil: "domcontentloaded" }).catch(() => {});
    results.headChefInviteManager = await api(hp, "POST", "/api/users/invite", { name: "Тест Тест", email: "new-manager@check.local", role: "manager" });
    results.headChefPromoteCook = await api(hp, "PUT", "/api/users/u-cook", { role: "manager" });
    results.headChefGrantSettings = await api(hp, "PUT", "/api/users/u-cook", { canManageSettings: true });
    results.managerRestoresWaiter = await api(mp, "PUT", "/api/users/u-waiter", { role: "waiter" });
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(RAW, "local-check.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
  }
})();
