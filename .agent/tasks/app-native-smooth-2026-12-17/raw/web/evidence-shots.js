// AC11 web evidence: web fallback scanner (fake camera), background-delivery toast (mocked
// OfflineAgent), /mini-offline/sync run (mocked WeSetupBackgroundSync bridge).
const { chromium } = require("playwright");
const fs = require("fs");
const OUT = "/home/user/HASSR-Online/.agent/tasks/app-native-smooth-2026-12-17/raw";
const STATE = "/tmp/claude-0/s/680583998125/scratchpad/smooth/tablet-state.json";
const BASE = "http://localhost:3000";
const APP_UA = "Mozilla/5.0 (Linux; Android 11; T10 Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)";
const BROWSER_UA = "Mozilla/5.0 (Linux; Android 11; T10 Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const STRONG = "window.__wesetupDevice=Object.freeze({ram:7.5,cores:8,lowRam:false,lite:false});";
const MOCK_AGENT = `(() => {
  window.__agentCalls = [];
  const agent = {
    setQueue: async (arg) => { window.__agentCalls.push(["setQueue", arg]); },
    refreshShell: async () => { window.__agentCalls.push(["refreshShell"]); },
    consumeReport: async () => { window.__agentCalls.push(["consumeReport"]); return { sent: 3, pending: 0, stuck: 0, at: Date.now() - 60000 }; },
  };
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android", Plugins: { OfflineAgent: agent } };
})();`;
const MOCK_SYNC_BRIDGE = `window.__syncReports = []; window.WeSetupBackgroundSync = { report: (json) => window.__syncReports.push(json) };`;

(async () => {
  const result = {};
  const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  try {
    // 1. Web fallback scanner: a browser (no Capacitor) on the linked tablet.
    {
      const ctx = await browser.newContext({ storageState: STATE, userAgent: BROWSER_UA, viewport: { width: 1280, height: 800 }, permissions: ["camera"], locale: "ru-RU" });
      await ctx.addInitScript({ content: STRONG });
      const page = await ctx.newPage();
      page.setDefaultTimeout(180000);
      await page.goto(BASE + "/mini/kiosk", { waitUntil: "load" });
      await page.waitForSelector('[data-testid="kiosk-home"]');
      await page.click('[data-testid="kiosk-dock-scan"]');
      const sheet = page.locator('[role="dialog"]').filter({ has: page.locator("video") }).first();
      await sheet.waitFor({ timeout: 30000 });
      await page.waitForFunction(() => { const v = document.querySelector('[role="dialog"] video'); return v && v.readyState >= 2 && v.videoWidth > 0; }, null, { timeout: 30000 });
      await page.waitForTimeout(1200);
      result.webScanner = await page.evaluate(() => ({ nativeBridge: !!window.Capacitor, dialog: document.querySelector('[role="dialog"]')?.getAttribute("aria-label"), video: (() => { const v = document.querySelector('[role="dialog"] video'); return v ? [v.videoWidth, v.videoHeight] : null; })() }));
      await page.screenshot({ path: `${OUT}/web-scanner-fallback.png` });
      await ctx.close();
    }
    // 2. Background-delivery toast in the app (OfflineAgent mocked: 3 records were sent while closed).
    {
      const ctx = await browser.newContext({ storageState: STATE, userAgent: APP_UA, viewport: { width: 1280, height: 800 }, locale: "ru-RU" });
      await ctx.addInitScript({ content: STRONG + MOCK_AGENT });
      const page = await ctx.newPage();
      page.setDefaultTimeout(180000);
      await page.goto(BASE + "/mini/kiosk", { waitUntil: "load" });
      await page.waitForSelector('[data-testid="kiosk-home"]');
      const toast = page.locator("[data-sonner-toast]").first();
      await toast.waitFor({ timeout: 60000 });
      await page.waitForTimeout(600);
      result.toast = { text: (await toast.innerText()).trim(), calls: await page.evaluate(() => window.__agentCalls) };
      await page.screenshot({ path: `${OUT}/background-sent-toast.png` });
      await ctx.close();
    }
    // 3. The invisible background page, as the closed app opens it.
    {
      const ctx = await browser.newContext({ userAgent: APP_UA, viewport: { width: 600, height: 400 }, locale: "ru-RU" });
      await ctx.addInitScript({ content: MOCK_SYNC_BRIDGE });
      const page = await ctx.newPage();
      page.setDefaultTimeout(180000);
      const res = await page.goto(BASE + "/mini-offline/sync", { waitUntil: "load" });
      await page.waitForFunction(() => window.__syncReports.length > 0, null, { timeout: 60000 });
      result.syncPage = { status: res.status(), reports: await page.evaluate(() => window.__syncReports), visibleText: (await page.evaluate(() => document.body.innerText)).trim().slice(0, 200) };
      await ctx.close();
    }
  } catch (e) {
    result.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    await browser.close();
    fs.writeFileSync(`${OUT}/web-evidence.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  }
})();
