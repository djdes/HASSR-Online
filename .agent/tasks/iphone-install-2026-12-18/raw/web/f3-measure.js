// F3: замер макета экрана «Домой» (шаг 4) на 320/360/390 px.
// Запуск: SHOTS=<папка для снимков> node f3-measure.js [base] > f3-measure.json
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const BASE = process.argv[2] || 'http://localhost:3000';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
(async () => {
  const browser = await chromium.launch();
  const out = {};
  for (const width of [320, 360, 390]) {
    const ctx = await browser.newContext({ userAgent: UA, viewport: { width, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/iphone`, { waitUntil: 'networkidle', timeout: 180000 });
    out[width] = await page.evaluate(() => {
      const home = document.querySelector('.iphone-home');
      const app = document.querySelector('.iphone-home-app');
      const label = app.querySelector(':scope > span');
      const icon = app.querySelector('img');
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), cx: +(b.x + b.width / 2).toFixed(1) }; };
      const range = document.createRange(); range.selectNodeContents(label);
      const tb = range.getBoundingClientRect();
      return {
        gridCols: getComputedStyle(home).gridTemplateColumns,
        app: r(app), icon: r(icon), label: r(label),
        text: { x: +tb.x.toFixed(1), w: +tb.width.toFixed(1), h: +tb.height.toFixed(1), cx: +(tb.x + tb.width / 2).toFixed(1) },
        slots: [...document.querySelectorAll('.iphone-home-slot')].map((s) => { const b = s.getBoundingClientRect(); return [+b.width.toFixed(1), +b.height.toFixed(1)]; }),
        mock: r(home.parentElement),
        docScroll: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
      };
    });
    await page.locator('.iphone-home').evaluate((el) => el.closest('[data-iphone-step]').scrollIntoView({ block: 'center' }));
    await page.locator('.iphone-home').evaluate((el) => el.parentElement.style.outline = '');
    await page.locator('[data-iphone-step]:has(.iphone-home)').screenshot({ path: `${process.env.SHOTS || '.'}/step4-${width}.png` });
    await ctx.close();
  }
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
