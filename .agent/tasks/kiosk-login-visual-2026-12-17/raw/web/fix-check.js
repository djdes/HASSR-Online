// Checks for the verifier's findings (dev server on :3000), session-local.
// Usage: node fix-check.js <outFile.json>
// 1) /mini/kiosk without the tablet cookie (a phone came from the helper's «Домой»):
//    «Войти по почте» must not bind the device without asking (no `auto=1`).
// 2) The same with a stale tablet cookie: auto-binding stays (`auto=1`).
// 3) An unlinked tablet never shows the dock or the settings gear, even before the
//    roster answers; a linked tablet shows both once it has.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const OUT = process.argv[2];
const BASE = 'http://localhost:3000';
const EMAIL = 'demo-screenshots@wesetup.local';
const pass = fs.readFileSync('/tmp/claude-0/s/680583998125/scratchpad/demo-pass.txt', 'utf8').trim();
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WeSetupApp/1.2.1 (android)';
const TABLET_UA = 'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.2.1 (android)';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function emailLoginFromKiosk(browser, { ua, viewport, cookie }) {
  const ctx = await browser.newContext({ viewport, userAgent: ua, locale: 'ru-RU', hasTouch: true });
  if (cookie) await ctx.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
  const p = await ctx.newPage();
  p.setDefaultTimeout(180000);
  await p.goto(BASE + '/mini/kiosk', { waitUntil: 'load' });
  await p.waitForSelector('[data-testid="kiosk-login"]');
  const context = await p.getAttribute('[data-testid="mini-login-choice"]', 'data-context');
  // Hydration can lag on the dev server: retry the click until the email view opens.
  for (let i = 0; i < 20; i += 1) {
    await p.click('[data-testid="mini-login-email"]');
    if (await p.waitForSelector('[data-testid="mini-login-email-view"]', { timeout: 3000 }).then(() => true, () => false)) break;
  }
  await p.fill('#email', EMAIL);
  await p.fill('#password', pass);
  await p.click('[data-testid="mini-login-email-view"] button[type=submit]');
  await p.waitForURL((u) => u.pathname.startsWith('/mini/tablet-setup'), { timeout: 180000 });
  const url = new URL(p.url());
  await ctx.close();
  return { context, url: url.pathname + url.search, auto: url.searchParams.get('auto') };
}

async function watchChrome(browser, { cookie, linkedClaim }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: TABLET_UA, locale: 'ru-RU', hasTouch: true });
  if (cookie) await ctx.addCookies([{ name: 'wesetup.kiosk', value: 'deleted-device-token', url: BASE }]);
  const p = await ctx.newPage();
  p.setDefaultTimeout(180000);
  if (linkedClaim) await p.goto(linkedClaim, { waitUntil: 'domcontentloaded' });
  // Sample the DOM from the first commit until the screen settles.
  await p.addInitScript(() => {
    window.__seen = { dock: false, gear: false, samples: 0 };
    const tick = () => {
      window.__seen.samples += 1;
      if (document.querySelector('[data-kiosk-dock]')) window.__seen.dock = true;
      if (document.querySelector('[data-testid="kiosk-settings-link"]')) window.__seen.gear = true;
      if (window.__seen.samples < 400) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new MutationObserver(() => {
      if (document.querySelector('[data-kiosk-dock]')) window.__seen.dock = true;
      if (document.querySelector('[data-testid="kiosk-settings-link"]')) window.__seen.gear = true;
    }).observe(document, { childList: true, subtree: true });
  });
  const res = await p.goto(BASE + '/mini/kiosk', { waitUntil: 'commit' });
  const html = await res.text();
  await p.waitForSelector(linkedClaim ? '[data-testid="kiosk-tiles"]' : '[data-testid="kiosk-login"]');
  await p.waitForTimeout(2500);
  const seen = await p.evaluate(() => window.__seen);
  const now = await p.evaluate(() => ({
    dock: !!document.querySelector('[data-kiosk-dock]'),
    gear: !!document.querySelector('[data-testid="kiosk-settings-link"]'),
  }));
  await ctx.close();
  return { ssrHasDock: html.includes('data-kiosk-dock'), ssrHasGear: html.includes('kiosk-settings-link'), everSeen: { dock: seen.dock, gear: seen.gear }, samples: seen.samples, settled: now };
}

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    r.phoneNoCookie = await emailLoginFromKiosk(browser, { ua: PHONE_UA, viewport: { width: 360, height: 780 }, cookie: false });
    log('phone, no tablet cookie', JSON.stringify(r.phoneNoCookie));
    r.phoneStaleCookie = await emailLoginFromKiosk(browser, { ua: PHONE_UA, viewport: { width: 360, height: 780 }, cookie: true });
    log('phone, stale tablet cookie', JSON.stringify(r.phoneStaleCookie));

    r.unlinkedTablet = await watchChrome(browser, { cookie: true });
    log('unlinked tablet', JSON.stringify(r.unlinkedTablet));

    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(180000);
    await page.goto(BASE + '/login', { waitUntil: 'load' });
    for (let i = 0; i < 20 && page.url().includes('/login'); i += 1) {
      await page.fill('#email', EMAIL);
      await page.fill('#password', pass);
      await page.click('form:has(#password) button[type=submit]');
      await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 8000 }).catch(() => undefined);
    }
    const enroll = await page.evaluate(async () => {
      const res = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Планшет: проверка исправлений', buildingIds: [] }) });
      return { status: res.status, claimUrl: (await res.json()).claimUrl };
    });
    await mgr.close();
    r.linkedTablet = await watchChrome(browser, { cookie: false, linkedClaim: enroll.claimUrl });
    log('linked tablet', JSON.stringify(r.linkedTablet));
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(r, null, 2));
    await browser.close();
  }
})();
