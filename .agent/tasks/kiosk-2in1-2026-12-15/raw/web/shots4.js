// Tablet home after the status fix: landscape, portrait and a phone width.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = '<scratchpad>/web';
const BASE = 'http://localhost:3000';
const pass = fs.readFileSync(OUT + '/../demo-pass.txt', 'utf8').trim();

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
      const res = await fetch('/api/kiosk/enroll?origin=' + encodeURIComponent(location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Планшет 5', buildingIds: [] }) });
      return (await res.json()).claimUrl;
    });
    await mgr.close();

    const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    const t = await tab.newPage();
    t.setDefaultTimeout(240000);
    await t.goto(claim, { waitUntil: 'domcontentloaded' });
    for (const [name, w, h] of [['20-kiosk-home', 1280, 800], ['24-kiosk-home-portrait', 800, 1280], ['25-kiosk-home-phone', 412, 915]]) {
      await t.setViewportSize({ width: w, height: h });
      await t.goto(BASE + '/mini/kiosk', { waitUntil: 'domcontentloaded' });
      await t.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
      await t.waitForTimeout(1500);
      r[name] = await t.evaluate(() => {
        const st = document.querySelector('[data-testid="kiosk-status"]');
        const spans = [...st.querySelectorAll('span, p')].filter((e) => e.children.length === 0 && e.textContent.trim());
        return {
          text: st.innerText.replace(/\s+/g, ' '),
          cut: spans.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      await t.screenshot({ path: `${OUT}/${name}.png` });
    }
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 1500);
  } finally {
    fs.writeFileSync(OUT + '/results4.json', JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
