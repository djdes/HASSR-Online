// Re-take settings / helper sheet / inspection with the current code.
const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync(OUT + '/../demo-pass.txt', 'utf8').trim();
const sql = (q) => execSync(`su postgres -c "psql -d wesetup_dev -tAc \\"${q.replace(/"/g, '\\\\\\"')}\\""`).toString().trim();

(async () => {
  const browser = await chromium.launch();
  const r = {};
  try {
    sql('update "Organization" set "perLocationJournals" = true where id = \'demo-screenshots\'');
    const ids = Object.fromEntries(sql('select name, id from "Building" where "organizationId" = \'demo-screenshots\'').split('\n').map((l) => l.split('|')));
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
      return (await res.json()).claimUrl;
    }, { label, buildingIds });
    const org = await enroll('Планшет организации', []);
    const one = await enroll('Планшет на Мира', [ids['Кафе на Мира']]);
    await mgr.close();

    for (const [claim, name] of [[org, 'org'], [one, 'one']]) {
      const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
      const t = await tab.newPage();
      t.setDefaultTimeout(240000);
      await t.goto(claim, { waitUntil: 'domcontentloaded' });
      await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
      await t.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
      await t.goto(BASE + '/mini/kiosk/settings', { waitUntil: 'domcontentloaded' });
      await t.waitForSelector('[data-testid="kiosk-settings-point"]');
      await t.waitForTimeout(2500);
      r[name + 'Settings'] = await t.evaluate(() => ({
        point: document.querySelector('[data-testid="kiosk-settings-point"]')?.innerText.replace(/\s+/g, ' '),
        choices: [...document.querySelectorAll('[data-testid^="kiosk-point-"]')].map((e) => e.innerText.trim()),
        summary: document.querySelector('[data-testid="kiosk-settings-summary"]')?.innerText.replace(/\s+/g, ' ').slice(0, 240),
      }));
      await t.screenshot({ path: `${OUT}/${name === 'org' ? '22-kiosk-settings' : '26-kiosk-settings-one-object'}.png`, fullPage: true });
      if (name === 'org') {
        await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
        await t.waitForSelector('[data-testid="kiosk-helper"]');
        await t.waitForTimeout(1500);
        await t.click('[data-testid="kiosk-helper"]');
        await t.waitForSelector('[data-testid="kiosk-helper-sheet"]');
        await t.waitForTimeout(800);
        await t.screenshot({ path: `${OUT}/21-kiosk-helper-sheet.png` });
        await t.goto(BASE + '/mini/kiosk/inspection', { waitUntil: 'domcontentloaded' });
        await t.waitForSelector('[data-testid="kiosk-dock"]');
        await t.waitForTimeout(2500);
        r.inspectionDockActive = await t.evaluate(() => document.querySelector('[data-testid="kiosk-dock-inspection"]')?.getAttribute('aria-current'));
        await t.screenshot({ path: `${OUT}/23-kiosk-inspection.png` });
      }
      await tab.close();
    }
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT + '/results6.json', JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
