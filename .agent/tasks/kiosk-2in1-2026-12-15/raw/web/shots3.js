// Offline tablet screen: load it with the network, then cut the network.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync(OUT + '/../demo-pass.txt', 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(240000);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'demo-screenshots@wesetup.local');
    await page.fill('#password', pass);
    await page.click('form:has(#password) button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    const claim = await page.evaluate(async () => {
      const res = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Планшет 3', buildingIds: [] }) });
      return (await res.json()).claimUrl;
    });
    await mgr.close();

    const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    const t = await tab.newPage();
    t.setDefaultTimeout(240000);
    await t.goto(claim, { waitUntil: 'domcontentloaded' });
    await t.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-point-all"]');
    await (await t.$('[data-testid^="kiosk-point-"]:has-text("Кафе на Мира")')).click();
    await t.waitForTimeout(1500);
    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
    await t.waitForTimeout(3000);

    // Offline screen: hydrate with the network, keep the server "unreachable" so it does not
    // return to the online screen, then cut the network.
    await t.route('**/api/build-info**', (route) => route.abort());
    await t.goto(BASE + '/mini-offline', { waitUntil: 'load' });
    await t.waitForSelector('[data-testid="offline-app"][data-kiosk="true"]', { timeout: 180000 });
    await tab.setOffline(true);
    await t.waitForSelector('[data-testid="kiosk-status"][data-title="readyOffline"]', { timeout: 60000 });
    await t.waitForTimeout(1500);
    const read = () => t.evaluate(() => {
      const st = document.querySelector('[data-testid="kiosk-status"]');
      return {
        title: st?.getAttribute('data-title'),
        detail: st?.getAttribute('data-detail'),
        tone: st?.getAttribute('data-tone'),
        text: st?.innerText.replace(/\s+/g, ' '),
        object: document.querySelector('[data-testid="kiosk-objects"]')?.innerText,
        tiles: ['kiosk-helper', 'kiosk-inspection', 'kiosk-scan'].filter((id) => document.querySelector(`[data-testid="kiosk-tiles"] [data-testid="${id}"]`)),
        dock: [...document.querySelectorAll('[data-kiosk-dock] a, [data-kiosk-dock] button')].map((e) => e.innerText.trim()),
        brand: !!document.querySelector('[data-testid="kiosk-brand"]'),
        pointPicker: !!document.querySelector('[data-testid="offline-point"]'),
      };
    });
    r.offline = await read();
    log('offline', JSON.stringify(r.offline));
    await t.screenshot({ path: OUT + '/41-offline-kiosk.png' });

    // «Пришла проверка» without the network: a notice instead of a page that cannot load.
    const insp = await t.$('[data-testid="kiosk-dock-inspection"]');
    if (insp) {
      await insp.click();
      await t.waitForTimeout(800);
      r.inspectionOffline = await t.evaluate(() => document.querySelector('[data-testid="offline-notice"]')?.innerText.replace(/\s+/g, ' '));
      log('inspection offline', r.inspectionOffline);
      await t.screenshot({ path: OUT + '/42-offline-inspection.png' });
      const home = await t.$('[data-testid="kiosk-dock-home"]');
      if (home) await home.click();
      await t.waitForTimeout(500);
      r.backHome = !!(await t.$('[data-testid="kiosk-home"]'));
    }

    // The network is back: the tablet returns to its online screen by itself.
    await t.unroute('**/api/build-info**');
    await tab.setOffline(false);
    await t.waitForURL((u) => u.pathname === '/mini/kiosk', { timeout: 120000 });
    r.returnedOnline = new URL(t.url()).pathname;
    log('returned', r.returnedOnline);
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT + '/results3.json', JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
