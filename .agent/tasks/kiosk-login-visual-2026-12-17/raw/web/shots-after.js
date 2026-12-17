// After-pass over the app screens (dev server on :3000), session-local.
// Usage: node shots-after.js <outDir>
// Differences from shots.js: a fresh enrollment per combination (claim links are
// single-use), the theme is set on the device (localStorage) before the first
// paint, app 1.2.1, plus the email view, the instructions sheet, the QR journal
// page in the app, tablet auto-binding after email login and the landing QR dialog.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2];
const PREFIX = 'after';
const BASE = 'http://localhost:3000';
const EMAIL = 'demo-screenshots@wesetup.local';
const pass = fs.readFileSync('/tmp/claude-0/s/680583998125/scratchpad/demo-pass.txt', 'utf8').trim();
const APP_UA = (device) =>
  device === 'phone'
    ? 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WeSetupApp/1.2.1 (android)'
    : 'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.2.1 (android)';
const SIZES = { phone: { width: 360, height: 780 }, tablet: { width: 1280, height: 800 } };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
fs.mkdirSync(OUT, { recursive: true });

async function appContext(browser, device, scheme) {
  const ctx = await browser.newContext({ viewport: SIZES[device], deviceScaleFactor: 1, locale: 'ru-RU', userAgent: APP_UA(device), colorScheme: scheme, hasTouch: true, isMobile: device === 'phone' });
  await ctx.addInitScript((s) => {
    try { localStorage.setItem('wesetup-theme-mode', s); localStorage.setItem('wesetup-app-theme', s); } catch {}
  }, scheme);
  return ctx;
}

async function layoutFacts(page) {
  return page.evaluate(() => {
    const r = (el) => (el ? el.getBoundingClientRect() : null);
    const pick = (sel) => { const b = r(document.querySelector(sel)); return b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null; };
    const visible = (sel) => { const el = document.querySelector(sel); if (!el) return false; const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    return {
      url: location.pathname + location.search,
      viewportMeta: document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? null,
      appFlag: document.documentElement.getAttribute('data-wesetup-app'),
      theme: document.querySelector('#mini-root')?.getAttribute('data-theme') ?? null,
      scrollW: document.documentElement.scrollWidth, innerW: innerWidth, scrollH: document.documentElement.scrollHeight, innerH: innerHeight,
      topbar: pick('.mini-topbar, header.sticky'), topbarVar: getComputedStyle(document.querySelector('#mini-root') ?? document.documentElement).getPropertyValue('--mini-topbar-h').trim() || null,
      brand: pick('[data-testid="kiosk-brand"]'), brandLogoH: pick('[data-testid="kiosk-brand"] svg, [data-testid="kiosk-brand"] img')?.[3] ?? null,
      back: pick('[data-testid="kiosk-back"], [data-testid="qr-back"]'), backVisible: visible('[data-testid="kiosk-back"], [data-testid="qr-back"]'),
      settingsLink: visible('[data-testid="kiosk-settings-link"]'),
      tiles: [...document.querySelectorAll('[data-testid="kiosk-tiles"] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      scan: pick('[data-testid="kiosk-scan"]'), inspection: pick('[data-testid="kiosk-inspection"]'), helper: pick('[data-testid="kiosk-helper"]'),
      cards: (() => { const box = (sel) => { const el = document.querySelector(sel)?.parentElement; if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; }; return { scan: box('[data-testid="kiosk-scan"]'), inspection: box('[data-testid="kiosk-inspection"]'), helper: box('[data-testid="kiosk-helper"]'), inspectionHelp: pick('[data-testid="kiosk-inspection-help"]') }; })(),
      header: pick('[data-testid="offline-app"] header, .mini-topbar--kiosk'),
      dock: pick('[data-kiosk-dock] > div'), dockButtons: [...document.querySelectorAll('[data-kiosk-dock] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      dockActive: [...document.querySelectorAll('[data-kiosk-dock] [aria-current="page"]')].map((e) => e.getAttribute('data-testid')),
      dockBg: (() => { const el = document.querySelector('[data-kiosk-dock] > div'); return el ? getComputedStyle(el).backgroundColor : null; })(),
      choice: [...document.querySelectorAll('[data-testid="mini-login-choice"] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      choiceContext: document.querySelector('[data-testid="mini-login-choice"]')?.getAttribute('data-context') ?? null,
      text: (document.querySelector('main') ?? document.body).innerText.slice(0, 500),
    };
  });
}

async function enroll(mgrPage, label) {
  return mgrPage.evaluate(async (l) => {
    const r = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: l, buildingIds: [] }) });
    return { status: r.status, body: await r.json() };
  }, label);
}

(async () => {
  const browser = await chromium.launch();
  const results = {};
  try {
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(300000);
    await page.goto(BASE + '/login', { waitUntil: 'load' });
    // A click before hydration does nothing on the dev server: retry until the URL changes.
    for (let i = 0; i < 20 && page.url().includes('/login'); i += 1) {
      await page.fill('#email', EMAIL);
      await page.fill('#password', pass);
      await page.click('form:has(#password) button[type=submit]');
      await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 8000 }).catch(() => undefined);
    }
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 });
    log('manager logged in');

    for (const scheme of ['light', 'dark']) {
      for (const device of ['phone', 'tablet']) {
        const tag = `${PREFIX}-${device}-${scheme}`;
        // 1) App without login: the choice screen, the instructions, the email view.
        const anon = await appContext(browser, device, scheme);
        const a = await anon.newPage();
        a.setDefaultTimeout(300000);
        await a.goto(BASE + '/mini?src=app', { waitUntil: 'domcontentloaded' });
        await a.waitForSelector('[data-testid="mini-login-choice"]');
        await a.waitForTimeout(2500);
        await a.screenshot({ path: path.join(OUT, `${tag}-01-login.png`) });
        results[`${tag}-login`] = await layoutFacts(a);
        await a.click('[data-testid="login-instructions"]');
        await a.waitForSelector('[data-testid="login-help"]');
        await a.waitForTimeout(1200);
        await a.screenshot({ path: path.join(OUT, `${tag}-01b-login-instructions.png`) });
        await a.keyboard.press('Escape');
        await a.waitForTimeout(800);
        await a.click('[data-testid="mini-login-email"]');
        await a.waitForSelector('[data-testid="mini-login-email-view"]');
        await a.waitForTimeout(1200);
        await a.screenshot({ path: path.join(OUT, `${tag}-01c-login-email.png`) });
        results[`${tag}-login-email`] = await layoutFacts(a);
        // 2) Tablet screen without binding (cookie of a deleted device).
        await anon.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
        await a.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
        await a.waitForSelector('[data-testid="kiosk-login"]');
        await a.waitForTimeout(3000);
        await a.screenshot({ path: path.join(OUT, `${tag}-02-kiosk-unlinked.png`) });
        results[`${tag}-unlinked`] = await layoutFacts(a);
        await anon.close();

        // 3) Linked tablet (fresh enrollment): home, settings, QR journal page.
        const e = await enroll(page, `Планшет для снимков ${tag}`);
        log('enroll', tag, e.status);
        const kctx = await appContext(browser, device, scheme);
        const k = await kctx.newPage();
        k.setDefaultTimeout(300000);
        await k.goto(e.body.claimUrl, { waitUntil: 'domcontentloaded' });
        await k.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
        await k.waitForSelector('[data-testid="kiosk-tiles"]');
        await k.waitForTimeout(4000);
        await k.screenshot({ path: path.join(OUT, `${tag}-03-kiosk-home.png`) });
        results[`${tag}-home`] = await layoutFacts(k);
        await k.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
        await k.waitForTimeout(4000);
        await k.screenshot({ path: path.join(OUT, `${tag}-04-kiosk-settings.png`) });
        results[`${tag}-settings`] = await layoutFacts(k);
        if (scheme === 'light') {
          await k.goto(BASE + '/journal-fill/demo-screenshots/climate_control', { waitUntil: 'domcontentloaded' });
          await k.waitForTimeout(2500);
          await k.screenshot({ path: path.join(OUT, `${tag}-05-qr-journal.png`) });
          results[`${tag}-qr-journal`] = await layoutFacts(k);
          // 6) The offline screen: same header, tiles and dock. Hydrate with the network,
          // keep the server "unreachable" so it does not return online, then cut the network.
          await k.route('**/api/build-info**', (route) => route.abort());
          await k.goto(BASE + '/mini-offline', { waitUntil: 'load' });
          await k.waitForSelector('[data-testid="offline-app"][data-kiosk="true"]', { timeout: 180000 });
          await kctx.setOffline(true);
          await k.waitForSelector('[data-testid="kiosk-status"][data-title="readyOffline"]', { timeout: 60000 });
          await k.waitForTimeout(1500);
          await k.screenshot({ path: path.join(OUT, `${tag}-08-offline-home.png`) });
          results[`${tag}-offline-home`] = await layoutFacts(k);
          const insp = await k.$('[data-testid="kiosk-dock-inspection"]');
          if (insp) {
            await insp.click();
            await k.waitForTimeout(1000);
            await k.screenshot({ path: path.join(OUT, `${tag}-09-offline-inspection.png`) });
            results[`${tag}-offline-inspection`] = await layoutFacts(k);
          }
          await kctx.setOffline(false);
          await k.unroute('**/api/build-info**');
        }
        await kctx.close();
        log('done', tag);
      }
    }

    // 4) Tablet auto-binding after email login on an unlinked tablet.
    {
      const tag = `${PREFIX}-tablet-light`;
      const ctx = await appContext(browser, 'tablet', 'light');
      await ctx.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
      const t = await ctx.newPage();
      t.setDefaultTimeout(300000);
      await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
      await t.waitForSelector('[data-testid="kiosk-login"]');
      await t.click('[data-testid="mini-login-email"]');
      await t.waitForSelector('#email');
      await t.fill('#email', EMAIL);
      await t.fill('#password', pass);
      await t.click('[data-testid="mini-login-email-view"] button[type=submit]');
      await t.waitForURL((u) => u.pathname.startsWith('/mini/tablet-setup'), { timeout: 300000 });
      results[`${tag}-autobind-url`] = t.url().replace(BASE, '');
      await t.waitForTimeout(2500);
      await t.screenshot({ path: path.join(OUT, `${tag}-06-autobind.png`) });
      results[`${tag}-autobind`] = await layoutFacts(t);
      const bind = await t.$('[data-testid="tablet-setup-next"]');
      if (bind) {
        await bind.click();
      }
      await t.waitForURL((u) => u.pathname === '/mini/kiosk', { timeout: 300000 }).catch(() => undefined);
      await t.waitForTimeout(4000);
      await t.screenshot({ path: path.join(OUT, `${tag}-07-autobind-done.png`) });
      results[`${tag}-autobind-done`] = await layoutFacts(t);
      await ctx.close();
      log('done autobind');
    }

    // 5) Landing: QR dialog, APK tab, with the auto-update line.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'ru-RU' });
      const l = await ctx.newPage();
      l.setDefaultTimeout(300000);
      await l.goto(BASE + '/', { waitUntil: 'load' });
      // The dev server hydrates late: a click before hydration does nothing, so retry.
      for (let i = 0; i < 30; i += 1) {
        await l.click('[data-app-qr-open]');
        const opened = await l.waitForSelector('[data-app-qr-dialog]', { timeout: 4000 }).then(() => true, () => false);
        if (opened) break;
      }
      await l.waitForSelector('[data-app-qr-dialog]', { timeout: 10000 });
      const apk = await l.$('[data-app-qr-target="apk"]');
      if (apk) await apk.click();
      await l.waitForSelector('[data-app-qr-autoupdate]');
      await l.waitForTimeout(800);
      await l.screenshot({ path: path.join(OUT, `${PREFIX}-landing-qr-dialog.png`) });
      results[`${PREFIX}-landing-qr`] = await l.evaluate(() => document.querySelector('[data-app-qr-autoupdate]')?.innerText ?? null);
      await ctx.close();
    }
  } finally {
    fs.writeFileSync(path.join(OUT, `${PREFIX}-results.json`), JSON.stringify(results, null, 2));
    await browser.close();
  }
})().catch((e) => { console.error(String(e).slice(0, 1200)); process.exit(1); });
