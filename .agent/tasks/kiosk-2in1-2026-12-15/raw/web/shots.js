// Session-local browser pass over the tablet screens (dev server on :3000).
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync('<scratchpad>/demo-pass.txt', 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

(async () => {
  const browser = await chromium.launch();
  const results = {};
  try {
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(240000);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'demo-screenshots@wesetup.local');
    await page.fill('#password', pass);
    await page.click('form:has(#password) button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 240000 });
    log('logged in', page.url());
    await page.goto(BASE + '/settings/kiosk', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="kiosk-binding"]', { timeout: 300000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: OUT + '/10-settings-binding.png', fullPage: true });
    results.bindingChips = await page.$$eval('[data-testid^="kiosk-binding-"]', (els) => els.map((e) => `${e.getAttribute('data-testid')}:${e.textContent.trim()}`));
    log('binding chips', results.bindingChips);

    const enroll = (label, buildingIds) => page.evaluate(async ([label, buildingIds]) => {
      const r = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label, buildingIds }),
      });
      return { status: r.status, body: await r.json() };
    }, [label, buildingIds]);
    const orgWide = await enroll('Планшет организации', []);
    const buildings = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="kiosk-binding-"]')].map((e) => e.getAttribute('data-testid')).filter((t) => t !== 'kiosk-binding-all').map((t) => t.replace('kiosk-binding-', '')));
    const onePoint = await enroll('Планшет на Ленина', buildings.slice(0, 1));
    log('enroll', orgWide.status, onePoint.status);
    results.enroll = { orgWide: orgWide.status, onePoint: onePoint.status };
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="kiosk-device-binding"]');
    await page.waitForTimeout(1000);
    results.deviceBindings = await page.$$eval('[data-testid="kiosk-device-binding"]', (els) => els.map((e) => e.textContent.trim()));
    await page.screenshot({ path: OUT + '/11-settings-devices.png', fullPage: true });
    log('device bindings', results.deviceBindings);

    // Tablet (whole organization), landscape 10".
    const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'ru-RU' });
    const t = await tab.newPage();
    t.setDefaultTimeout(300000);
    await t.goto(orgWide.body.claimUrl, { waitUntil: 'domcontentloaded' });
    log('claimed ->', t.url());
    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-tiles"]');
    await t.waitForTimeout(6000);
    await t.screenshot({ path: OUT + '/20-kiosk-home.png' });
    results.home = await t.evaluate(() => ({
      tiles: [...document.querySelectorAll('[data-testid="kiosk-tiles"] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      dock: !!document.querySelector('[data-kiosk-dock]'),
      syncBlock: !!document.querySelector('[data-testid="kiosk-sync"]'),
      naSvyazi: document.body.innerText.includes('На связи'),
      status: document.querySelector('[data-testid="kiosk-status"]')?.innerText ?? null,
      brandHref: document.querySelector('[data-testid="kiosk-brand"]')?.getAttribute('href') ?? null,
    }));
    log('home', JSON.stringify(results.home));

    // Helper tile in a browser (no native plugin): explanation sheet.
    await t.click('[data-testid="kiosk-helper"]');
    await t.waitForTimeout(1500);
    await t.screenshot({ path: OUT + '/21-kiosk-helper-sheet.png' });
    results.helperSheet = await t.evaluate(() => [...document.querySelectorAll('a[href*="/download/android"]')].length);
    await t.keyboard.press('Escape');
    await t.waitForTimeout(800);

    await t.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
    await t.waitForTimeout(8000);
    await t.screenshot({ path: OUT + '/22-kiosk-settings.png', fullPage: true });
    results.settingsText = (await t.evaluate(() => document.querySelector('main')?.innerText ?? '')).slice(0, 600);

    await t.goto(BASE + '/mini/kiosk/inspection', { waitUntil: 'domcontentloaded' });
    await t.waitForTimeout(6000);
    await t.screenshot({ path: OUT + '/23-kiosk-inspection.png' });

    // QR sticker page (server HTML journal-fill) on the tablet and on an ordinary phone.
    await t.goto(BASE + '/journal-fill/demo-screenshots/hygiene', { waitUntil: 'domcontentloaded' });
    await t.waitForTimeout(3000);
    await t.screenshot({ path: OUT + '/30-journal-fill-tablet.png' });
    results.journalFillTablet = await t.evaluate(() => [...document.querySelectorAll('[data-kiosk-dock] a')].map((a) => a.getAttribute('href')));
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ru-RU' });
    const p = await phone.newPage();
    await p.goto(BASE + '/journal-fill/demo-screenshots/hygiene', { waitUntil: 'domcontentloaded', timeout: 240000 });
    results.journalFillPhoneDock = await p.evaluate(() => !!document.querySelector('[data-kiosk-dock]'));

    // Offline screen: open it, then drop the network before it bounces home.
    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForTimeout(15000); // let the sync agent store the offline pack
    await t.goto(BASE + '/mini-offline', { waitUntil: 'domcontentloaded' });
    await tab.setOffline(true);
    await t.waitForSelector('[data-testid="offline-app"][data-kiosk="true"]', { timeout: 120000 }).catch(() => null);
    await t.waitForTimeout(5000);
    await t.screenshot({ path: OUT + '/40-offline-kiosk.png' });
    results.offline = await t.evaluate(() => ({
      kiosk: !!document.querySelector('[data-testid="offline-app"][data-kiosk="true"]'),
      dock: !!document.querySelector('[data-kiosk-dock]'),
      status: document.querySelector('[data-testid="kiosk-status"]')?.innerText ?? null,
      text: (document.body.innerText || '').slice(0, 400),
    }));
    log('offline', JSON.stringify(results.offline));
    await tab.setOffline(false);
  } catch (e) {
    results.error = String(e && e.stack || e);
  } finally {
    fs.writeFileSync(OUT + '/results.json', JSON.stringify(results, null, 2));
    await browser.close();
    console.log(JSON.stringify(results, null, 2).slice(0, 4000));
  }
})();
