// Browser checks on wesetup.ru after the deploy (no login, public screens only).
// Usage: node prod-browser.js <outFile.json> <shotsDir>
// 1) Landing: «QR-код для скачивания» → «Файл APK» → the auto-update line (AC1).
// 2) The app's first screen /mini/login, Android app user agent, 360×780 (AC2, AC6).
// 3) /mini/kiosk with the cookie of a deleted tablet: the choice block, no dock or gear (AC2).
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const [OUT, SHOTS] = process.argv.slice(2);
const BASE = 'https://wesetup.ru';
const APP_UA = 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WeSetupApp/1.2.1 (android)';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// The outbound proxy of this session drops some connections to wesetup.ru: retry a step.
async function attempt(name, fn, tries = 4) {
  let last;
  for (let i = 1; i <= tries; i += 1) {
    try {
      const r = await fn();
      log(name, 'ok, attempt', i);
      return { ok: true, attempt: i, ...r };
    } catch (e) {
      last = String((e && e.message) || e).split('\n')[0].slice(0, 300);
      log(name, 'failed, attempt', i, last);
    }
  }
  return { ok: false, error: last };
}

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    r.landingQr = await attempt('landing QR', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
      try {
        const l = await ctx.newPage();
        l.setDefaultTimeout(60000);
        await l.goto(BASE + '/', { waitUntil: 'load' });
        for (let i = 0; i < 15; i += 1) {
          await l.click('[data-app-qr-open]');
          if (await l.waitForSelector('[data-app-qr-dialog]', { timeout: 4000 }).then(() => true, () => false)) break;
        }
        await l.click('[data-app-qr-target="apk"]');
        await l.waitForSelector('[data-app-qr-autoupdate]');
        await l.waitForTimeout(800);
        await l.screenshot({ path: path.join(SHOTS, 'prod-landing-qr-apk.png') });
        return { autoUpdate: await l.evaluate(() => document.querySelector('[data-app-qr-autoupdate]')?.innerText ?? null) };
      } finally {
        await ctx.close();
      }
    });

    const facts = () => ({
      viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null,
      choice: document.querySelector('[data-testid="mini-login-choice"]')?.getAttribute('data-context') ?? null,
      buttons: ['mini-login-email', 'mini-login-qr', 'login-helper', 'login-instructions'].map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return [id, null];
        const b = el.getBoundingClientRect();
        return [id, Math.round(b.width) + 'x' + Math.round(b.height)];
      }),
      dock: !!document.querySelector('[data-kiosk-dock]'),
      gear: !!document.querySelector('[data-testid="kiosk-settings-link"]'),
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    });

    r.appLogin = await attempt('app /mini/login', async () => {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, userAgent: APP_UA, locale: 'ru-RU', hasTouch: true, isMobile: true });
      try {
        const p = await ctx.newPage();
        p.setDefaultTimeout(60000);
        await p.goto(BASE + '/mini/login', { waitUntil: 'load' });
        await p.waitForSelector('[data-testid="mini-login-choice"]');
        await p.waitForTimeout(1500);
        await p.screenshot({ path: path.join(SHOTS, 'prod-app-login-360.png') });
        return await p.evaluate(facts);
      } finally {
        await ctx.close();
      }
    });

    r.appKioskUnlinked = await attempt('app /mini/kiosk unlinked', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: APP_UA.replace('SM-A145F', 'SM-X200').replace(' Mobile Safari', ' Safari'), locale: 'ru-RU', hasTouch: true });
      try {
        await ctx.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
        const p = await ctx.newPage();
        p.setDefaultTimeout(60000);
        await p.goto(BASE + '/mini/kiosk', { waitUntil: 'load' });
        await p.waitForSelector('[data-testid="mini-login-choice"]');
        await p.waitForTimeout(1500);
        await p.screenshot({ path: path.join(SHOTS, 'prod-app-kiosk-unlinked-1280.png') });
        return await p.evaluate(facts);
      } finally {
        await ctx.close();
      }
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(r, null, 2));
    await browser.close();
  }
})();
