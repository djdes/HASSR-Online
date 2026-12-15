// Second pass: status width, object choice (shared vs split journals), offline tablet screen.
const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync(OUT + '/../demo-pass.txt', 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sql = (q) => execSync(`su postgres -c "psql -d wesetup_dev -tAc \\"${q.replace(/"/g, '\\\\\\"')}\\""`).toString().trim();

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    sql('update "Organization" set "perLocationJournals" = false where id = \'demo-screenshots\'');
    const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' });
    const page = await mgr.newPage();
    page.setDefaultTimeout(240000);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'demo-screenshots@wesetup.local');
    await page.fill('#password', pass);
    await page.click('form:has(#password) button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    const claim = await page.evaluate(async () => {
      const res = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Планшет 2', buildingIds: [] }) });
      return (await res.json()).claimUrl;
    });
    await mgr.close();

    const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    const t = await tab.newPage();
    t.setDefaultTimeout(240000);
    await t.goto(claim, { waitUntil: 'domcontentloaded' });
    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-status-refresh"]');
    await t.waitForTimeout(4000);
    r.statusDetail = await t.evaluate(() => {
      const el = document.querySelector('[data-testid="kiosk-status-refresh"] span');
      return { text: el?.textContent, cut: el ? el.scrollWidth > el.clientWidth : null };
    });
    log('status', JSON.stringify(r.statusDetail));

    await t.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-settings-point"]');
    await t.waitForTimeout(2000);
    r.sharedJournals = await t.evaluate(() => ({
      text: document.querySelector('[data-testid="kiosk-settings-point"]')?.innerText,
      choices: document.querySelectorAll('[data-testid^="kiosk-point-"]').length,
    }));
    log('shared', JSON.stringify(r.sharedJournals));

    sql('update "Organization" set "perLocationJournals" = true where id = \'demo-screenshots\'');
    await t.reload({ waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-point-all"]');
    r.splitJournals = await t.evaluate(() => [...document.querySelectorAll('[data-testid^="kiosk-point-"]')].map((e) => e.innerText.trim()));
    log('split', JSON.stringify(r.splitJournals));
    const mira = await t.$('[data-testid^="kiosk-point-"]:has-text("Кафе на Мира")');
    await mira.click();
    await t.waitForTimeout(1500);
    r.summaryAfterChoice = await t.evaluate(() => document.querySelector('[data-testid="kiosk-settings-summary"]')?.innerText.replace(/\s+/g, ' ').slice(0, 300));
    log('summary', r.summaryAfterChoice);

    await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
    await t.waitForSelector('[data-testid="kiosk-objects"]').catch(() => null);
    await t.waitForTimeout(15000); // the sync agent refreshes the offline pack
    r.homeObject = await t.evaluate(() => document.querySelector('[data-testid="kiosk-objects"]')?.innerText ?? document.querySelector('main')?.innerText.slice(0, 200));
    log('home object', r.homeObject);

    await t.goto(BASE + '/mini-offline', { waitUntil: 'domcontentloaded' });
    await tab.setOffline(true);
    await t.waitForSelector('[data-testid="offline-app"]', { timeout: 120000 });
    await t.waitForTimeout(6000);
    r.offline = await t.evaluate(() => ({
      kiosk: document.querySelector('[data-testid="offline-app"]')?.getAttribute('data-kiosk'),
      dock: !!document.querySelector('[data-kiosk-dock]'),
      status: document.querySelector('[data-testid="kiosk-status"]')?.innerText,
      object: document.querySelector('[data-testid="kiosk-objects"]')?.innerText,
      tiles: [...document.querySelectorAll('[data-testid="kiosk-tiles"] [data-testid]')].map((e) => e.getAttribute('data-testid')),
      pointPicker: !!document.querySelector('[data-testid^="offline-point"]'),
    }));
    log('offline', JSON.stringify(r.offline));
    await t.screenshot({ path: OUT + '/41-offline-kiosk.png' });
    await tab.setOffline(false);
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT + '/results2.json', JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
