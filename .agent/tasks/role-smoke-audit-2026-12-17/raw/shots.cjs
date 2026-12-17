/*
 * Screenshots per role (local dev server). Signs in through the API, opens a fixed list of screens,
 * waits for the content skeleton to go, and saves <out>/<account>--<name>.png. Records page errors,
 * the final URL, the access-denied marker, horizontal overflow and the sidebar menu labels.
 *
 *   SEED=seed.json node shots.cjs <outDir> [accounts] [screens]
 */
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const BASE = process.env.BASE || "http://localhost:3005";
const seed = JSON.parse(fs.readFileSync(process.env.SEED, "utf8").trim().split("\n").pop());
const OUT = process.argv[2] || "shots";
const ACCOUNTS = process.argv[3] ? process.argv[3].split(",") : Object.keys(seed.accounts);
const SCALE = Number(process.env.SCALE || 1);
fs.mkdirSync(OUT, { recursive: true });

const docs = seed.docs;
const SCREENS = {
  home: "/",
  journals: "/journals",
  hygieneDoc: `/journals/hygiene/documents/${docs.hygiene}`,
  fryerDoc: `/journals/fryer_oil/documents/${docs.fryer_oil}`,
  cleaningDoc: `/journals/cleaning/documents/${docs.cleaning}`,
  staff: "/staff",
  settings: "/settings",
  reports: "/reports",
  dashboard: "/dashboard",
  ccpNew: "/journals/ccp_monitoring/new",
  trace: "/journals/traceability/SMOKE-BATCH-1",
  team: "/team",
  controlBoard: "/control-board",
};
const ONLY_SCREENS = process.argv[4] ? process.argv[4].split(",") : Object.keys(SCREENS);
const NOISE = /Download the React DevTools|\[HMR\]|\[Fast Refresh\]|favicon|webpack-hmr|Third-party cookie|translation-overrides/i;

async function login(browser, email) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SCALE, locale: "ru-RU" });
  const csrf = await (await context.request.get(`${BASE}/api/auth/csrf`)).json();
  await context.request.post(`${BASE}/api/auth/callback/credentials`, {
    form: { csrfToken: csrf.csrfToken, email, password: seed.password, json: "true", callbackUrl: `${BASE}/journals` },
    maxRedirects: 0,
  });
  return context;
}

(async () => {
  const executablePath = fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const report = fs.existsSync(path.join(OUT, "report.json")) ? JSON.parse(fs.readFileSync(path.join(OUT, "report.json"), "utf8")) : {};
  try {
    for (const key of ACCOUNTS) {
      const acc = seed.accounts[key];
      if (!acc) continue;
      const context = await login(browser, acc.email);
      const page = await context.newPage();
      let errors = [];
      page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
      page.on("console", (m) => { if (m.type() === "error" && !NOISE.test(m.text())) errors.push(m.text().slice(0, 300)); });
      report[key] = report[key] || {};
      for (const name of ONLY_SCREENS) {
        const url = SCREENS[name];
        errors = [];
        const t0 = Date.now();
        let status = null;
        try {
          const res = await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: 240_000 });
          status = res ? res.status() : null;
          await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
          await page.waitForFunction(() => !document.querySelector("[data-content-pending]"), null, { timeout: 30_000 }).catch(() => {});
          await page.waitForTimeout(1200);
          // Close a «what's new» / journal guide / onboarding dialog if it covers the page
          // (the dialog text is kept in the report).
          const dialogText = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent?.trim().slice(0, 120) || null);
          if (dialogText) {
            for (let i = 0; i < 3; i += 1) {
              const btn = page.locator('[role="dialog"] button:has-text("Понятно"), [role="dialog"] button:has-text("Закрыть"), [role="dialog"] button[aria-label="Закрыть"]').first();
              if (!(await btn.count())) { await page.keyboard.press("Escape").catch(() => {}); }
              else await btn.click({ timeout: 3000 }).catch(() => page.keyboard.press("Escape").catch(() => {}));
              await page.waitForTimeout(500);
              if (!(await page.locator('[role="dialog"]').count())) break;
            }
          }
          const info = await page.evaluate(() => {
            const denied = document.querySelector("[data-access-denied]")?.getAttribute("data-access-denied") || null;
            const nav = [...document.querySelectorAll("aside a, nav a, header a")].map((a) => `${(a.textContent || "").trim().slice(0, 40)}|${a.getAttribute("href") || ""}`).filter((x) => !x.startsWith("|"));
            const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 2;
            const dialog = document.querySelector('[role="dialog"]')?.textContent?.trim().slice(0, 120) || null;
            const h1 = document.querySelector("h1")?.textContent?.trim().slice(0, 120) || null;
            return { denied, nav: [...new Set(nav)].slice(0, 200), overflow, dialogLeft: dialog, h1 };
          });
          await page.screenshot({ path: path.join(OUT, `${key}--${name}.png`) });
          report[key][name] = { url, status, final: page.url().replace(BASE, ""), ms: Date.now() - t0, errors: [...new Set(errors)].slice(0, 8), dialog: dialogText, ...info };
        } catch (e) {
          report[key][name] = { url, status, error: String(e).slice(0, 300) };
        }
        console.log(`${key} ${name}: ${JSON.stringify({ final: report[key][name].final, denied: report[key][name].denied, h1: report[key][name].h1, errors: (report[key][name].errors || []).length })}`);
      }
      await context.close();
      fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 1));
    }
  } finally {
    await browser.close();
  }
})();
