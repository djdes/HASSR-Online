// Session-local browser pass over the app screens (dev server on :3000).
// Usage: node shots.js <outDir> <prefix>   (prefix: before | after)
// The repo pins its own Playwright; use the session's preinstalled one (its browser is installed).
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2];
const PREFIX = process.argv[3] || 'shot';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync('/tmp/claude-0/s/680583998125/scratchpad/demo-pass.txt', 'utf8').trim();
const APP_UA = (device) =>
  device === 'phone'
    ? 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WeSetupApp/1.2.0 (android)'
    : 'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.2.0 (android)';
const SIZES = { phone: { width: 360, height: 780 }, tablet: { width: 1280, height: 800 }, portrait: { width: 800, height: 1280 } };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
fs.mkdirSync(OUT, { recursive: true });

async function appContext(browser, device, scheme) {
  return browser.newContext({ viewport: SIZES[device], deviceScaleFactor: 1, locale: 'ru-RU', userAgent: APP_UA(device === 'portrait' ? 'tablet' : device), colorScheme: scheme, hasTouch: true, isMobile: device === 'phone' });
}

async function layoutFacts(page) {
  return page.evaluate(() => {
    const r = (el) => (el ? el.getBoundingClientRect() : null);
    const pick = (sel) => { const b = r(document.querySelector(sel)); return b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null; };
    return {
      url: location.pathname + location.search,
      viewportMeta: document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? null,
      scrollW: document.documentElement.scrollWidth, innerW: innerWidth, scrollH: document.documentElement.scrollHeight, innerH: innerHeight,
      brand: pick('[data-testid="kiosk-brand"]'),
      back: pick('[data-testid="kiosk-back"], [data-testid="mini-topbar-back"]'),
      tiles: [...document.querySelectorAll('[data-testid="kiosk-tiles"] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      scan: pick('[data-testid="kiosk-scan"]'), inspection: pick('[data-testid="kiosk-inspection"]'), helper: pick('[data-testid="kiosk-helper"]'),
      dock: pick('[data-kiosk-dock] > div'), dockButtons: [...document.querySelectorAll('[data-kiosk-dock] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      choice: [...document.querySelectorAll('[data-testid^="app-start-"], [data-testid^="mini-login-"]')].map((e) => e.getAttribute('data-testid')),
      text: (document.querySelector('main') ?? document.body).innerText.slice(0, 400),
    };
  });
}

(async () => {
  const browser = await chromium.launch();
  const results = {};
  try {
    // Manager: enroll an organization-wide tablet.
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(300000);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'demo-screenshots@wesetup.local');
    await page.fill('#password', pass);
    await page.click('form:has(#password) button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 300000 });
    log('manager logged in');
    const enroll = await page.evaluate(async () => {
      const r = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Планшет для снимков', buildingIds: [] }) });
      return { status: r.status, body: await r.json() };
    });
    log('enroll', enroll.status);

    for (const scheme of ['light', 'dark']) {
      for (const device of ['phone', 'tablet']) {
        const tag = `${PREFIX}-${device}-${scheme}`;
        // 1) App without login: first screen.
        const anon = await appContext(browser, device, scheme);
        const a = await anon.newPage();
        a.setDefaultTimeout(300000);
        await a.goto(BASE + '/mini?src=app', { waitUntil: 'domcontentloaded' });
        await a.waitForTimeout(5000);
        await a.screenshot({ path: path.join(OUT, `${tag}-01-login.png`) });
        results[`${tag}-login`] = await layoutFacts(a);
        // 2) Tablet screen without binding (cookie of a deleted device).
        await anon.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
        await a.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
        await a.waitForTimeout(6000);
        await a.screenshot({ path: path.join(OUT, `${tag}-02-kiosk-unlinked.png`) });
        results[`${tag}-unlinked`] = await layoutFacts(a);
        await anon.close();

        // 3) Linked tablet: home, settings, inspection.
        const kctx = await appContext(browser, device, scheme);
        const k = await kctx.newPage();
        k.setDefaultTimeout(300000);
        await k.goto(enroll.body.claimUrl, { waitUntil: 'domcontentloaded' });
        await k.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
        await k.waitForSelector('[data-testid="kiosk-tiles"]');
        await k.waitForTimeout(5000);
        await k.screenshot({ path: path.join(OUT, `${tag}-03-kiosk-home.png`) });
        results[`${tag}-home`] = await layoutFacts(k);
        await k.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
        await k.waitForTimeout(5000);
        await k.screenshot({ path: path.join(OUT, `${tag}-04-kiosk-settings.png`) });
        results[`${tag}-settings`] = await layoutFacts(k);
        await kctx.close();
        log('done', tag);
      }
    }
  } finally {
    fs.writeFileSync(path.join(OUT, `${PREFIX}-results.json`), JSON.stringify(results, null, 2));
    await browser.close();
  }
})().catch((e) => { console.error(String(e).slice(0, 800)); process.exit(1); });
