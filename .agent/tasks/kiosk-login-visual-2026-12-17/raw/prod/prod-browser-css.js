// Phone screens of the app on wesetup.ru with production stylesheets delivered reliably.
// The outbound proxy of this session cuts large transfers (the 475 KB main stylesheet), and a
// page without it looks broken. Here the browser loads the production HTML and scripts as usual,
// but `/_next/static/css/*.css` is served from copies fetched from wesetup.ru with curl (same
// files, same names — content-hashed). Failed requests are recorded.
// Usage: node prod-browser-css.js <cssDir> <outFile.json> <shotsDir>
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const [CSS_DIR, OUT, SHOTS] = process.argv.slice(2);
const BASE = 'https://wesetup.ru';
const APP_UA = 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WeSetupApp/1.2.1 (android)';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const facts = () => ({
  viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null,
  choice: document.querySelector('[data-testid="mini-login-choice"]')?.getAttribute('data-context') ?? null,
  buttons: Object.fromEntries(['mini-login-email', 'mini-login-qr', 'login-helper', 'login-instructions'].map((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return [id, null];
    const b = el.getBoundingClientRect();
    return [id, [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]];
  })),
  dock: !!document.querySelector('[data-kiosk-dock]'),
  gear: !!document.querySelector('[data-testid="kiosk-settings-link"]'),
  scrollW: document.documentElement.scrollWidth,
  innerW: window.innerWidth,
  scrollH: document.documentElement.scrollHeight,
  innerH: window.innerHeight,
});

async function check(browser, name, urlPath, cookie) {
  for (let i = 1; i <= 4; i += 1) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, userAgent: APP_UA, locale: 'ru-RU', hasTouch: true, isMobile: true });
    const failed = [];
    const cssServed = [];
    try {
      if (cookie) await ctx.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
      await ctx.route('**/_next/static/css/**', async (route) => {
        const file = path.join(CSS_DIR, path.basename(new URL(route.request().url()).pathname));
        if (fs.existsSync(file)) {
          cssServed.push(path.basename(file));
          return route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: fs.readFileSync(file) });
        }
        return route.continue();
      });
      const p = await ctx.newPage();
      p.on('requestfailed', (req) => failed.push(`${req.failure()?.errorText ?? 'failed'} ${req.url().replace(BASE, '')}`.slice(0, 200)));
      p.on('response', (res) => { if (res.status() >= 400) failed.push(`${res.status()} ${res.url().replace(BASE, '')}`.slice(0, 200)); });
      p.setDefaultTimeout(60000);
      await p.goto(BASE + urlPath, { waitUntil: 'load' });
      await p.waitForSelector('[data-testid="mini-login-choice"]');
      await p.waitForTimeout(2000);
      await p.screenshot({ path: path.join(SHOTS, `prod-${name}.png`) });
      const f = await p.evaluate(facts);
      log(name, 'ok, attempt', i);
      return { ok: true, attempt: i, cssServed: [...new Set(cssServed)], failedRequests: failed, ...f };
    } catch (e) {
      log(name, 'failed, attempt', i, String((e && e.message) || e).split('\n')[0].slice(0, 200));
    } finally {
      await ctx.close();
    }
  }
  return { ok: false };
}

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    r.appLoginPhone = await check(browser, 'app-login-360-css', '/mini/login', false);
    r.appKioskUnlinkedPhone = await check(browser, 'app-kiosk-unlinked-360-css', '/mini/kiosk', true);
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(r, null, 2));
    await browser.close();
  }
})();
