// Offline header objects (as online), scan entry from a sticker page, dock layer.
const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync(OUT + '/../demo-pass.txt', 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sql = (q) => execSync(`su postgres -c "psql -d wesetup_dev -tAc \\"${q.replace(/"/g, '\\\\\\"')}\\""`).toString().trim();

async function tablet(browser, claim, name) {
  const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
  const t = await tab.newPage();
  t.setDefaultTimeout(240000);
  const r = {};
  try {
    await t.goto(claim, { waitUntil: 'domcontentloaded' });
    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
    await t.waitForTimeout(2000);
    r.online = await t.evaluate(() => document.querySelector('[data-testid="kiosk-objects"]')?.innerText.replace(/\s+/g, ' ').trim());
    r.dockZ = await t.evaluate(() => getComputedStyle(document.querySelector('[data-kiosk-dock]')).zIndex);
    await t.route('**/api/build-info**', (route) => route.abort());
    await t.goto(BASE + '/mini-offline', { waitUntil: 'load' });
    await t.waitForSelector('[data-testid="offline-app"][data-kiosk="true"]', { timeout: 180000 });
    await tab.setOffline(true);
    await t.waitForSelector('[data-testid="kiosk-status"][data-title="readyOffline"]', { timeout: 60000 });
    await t.waitForTimeout(1000);
    r.offline = await t.evaluate(() => document.querySelector('[data-testid="kiosk-objects"]')?.innerText.replace(/\s+/g, ' ').trim());
    r.offlineList = await t.evaluate(() => document.querySelector('[data-testid="kiosk-objects"]')?.tagName);
    await t.screenshot({ path: `${OUT}/${name}-offline.png` });
    // The dock's «Сканировать QR» on a sticker page with no network lands here with this anchor.
    await t.evaluate(() => { location.hash = 'u=' + encodeURIComponent('/mini/kiosk?scan=1'); });
    await t.waitForSelector('[data-testid="offline-scanner"]', { timeout: 15000 }).catch(() => null);
    r.scanEntry = await t.evaluate(() => {
      const s = document.querySelector('[data-testid="offline-scanner"]');
      const dock = document.querySelector('[data-kiosk-dock]');
      if (!s) return { scanner: false };
      // Which layer is on top where the dock is: the scanner must cover it.
      const rect = dock.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { scanner: true, dockCovered: !dock.contains(top), hash: location.hash };
    });
    await t.screenshot({ path: `${OUT}/${name}-scan-entry.png` });
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1200);
  } finally {
    await tab.close();
  }
  return r;
}

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    sql('update "Organization" set "perLocationJournals" = false where id = \'demo-screenshots\'');
    const ids = Object.fromEntries(sql('select name, id from "Building" where "organizationId" = \'demo-screenshots\'').split('\n').map((l) => l.split('|')));
    r.buildings = Object.keys(ids);
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(240000);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'demo-screenshots@wesetup.local');
    await page.fill('#password', pass);
    await page.click('form:has(#password) button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    const enroll = (label, buildingIds) => page.evaluate(async ({ label, buildingIds }) => {
      const res = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label, buildingIds }) });
      return { status: res.status, claimUrl: (await res.json()).claimUrl };
    }, { label, buildingIds });
    const one = await enroll('Планшет Ленина', [ids['Кафе на Ленина']]);
    const two = await enroll('Планшет двух кафе', [ids['Кафе на Ленина'], ids['Кафе на Мира']]);
    r.enroll = [one.status, two.status];
    await mgr.close();
    r.oneObject = await tablet(browser, one.claimUrl, '43-one-object');
    log('one', JSON.stringify(r.oneObject));
    r.twoObjects = await tablet(browser, two.claimUrl, '44-two-objects');
    log('two', JSON.stringify(r.twoObjects));
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT + '/results5.json', JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
