// A window opened from the bottom of a long page: are its boxes ON THE SCREEN the same with and without the fix?
// (sweep.cjs compares document coordinates — viewport y + scrollY — so a `position: fixed` window "moves" in its
// comparison whenever the page under it changes height and the browser keeps the scroll anchor.)
// Usage: node ab-window.cjs <route> <width> <button text> [auth.json]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const [route, width, label, auth] = process.argv.slice(2);
const changed = JSON.parse(fs.readFileSync(path.join(__dirname, 'changed-classes.json'), 'utf8')).filter((c) => c.inBase === 0 && !/^fixed /.test(c.cls)).map((c) => c.cls);
const OLD_RULES = '@media (max-width: 767px) { .app-shell main .grid.lg\\:grid-cols-2, .app-shell main .grid.md\\:grid-cols-2 { grid-template-columns: 1fr !important; } } @media (max-width: 389px) { .app-shell main .grid.grid-cols-2:not(.no-mobile-shrink) { grid-template-columns: 1fr !important; } }';
const REVERT = `(${fs.readFileSync(path.join(__dirname, 'revert-inpage.js'), 'utf8').trim().replace(/^\/\/.*$/gm, '')})`;
const BOXES = `(() => { const root = document.querySelector('[data-slot="dialog-content"]'); return [root, ...root.querySelectorAll('*')].filter((el) => !(el.closest('svg') && el.tagName.toLowerCase() !== 'svg')).map((el) => { const r = el.getBoundingClientRect(); return el.tagName.toLowerCase() + ' ' + [r.x, r.y, r.width, r.height].map(Math.round).join(','); }); })()`;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...(auth ? { storageState: auth } : {}), viewport: { width: Number(width), height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:3111${route}`, { waitUntil: 'load' });
  await page.waitForTimeout(2000);
  await page.locator('main button:visible', { hasText: label }).last().click();
  await page.waitForTimeout(1000);
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
  await page.waitForTimeout(300);
  const withFix = await page.evaluate(BOXES); const scrollWith = await page.evaluate('Math.round(scrollY)');
  const reverted = await page.evaluate(`${REVERT}(${JSON.stringify(changed)}, ${JSON.stringify(OLD_RULES)})`);
  await page.waitForTimeout(300);
  const without = await page.evaluate(BOXES); const scrollWithout = await page.evaluate('Math.round(scrollY)');
  const different = withFix.filter((b, i) => b !== without[i]).length;
  console.log(`${route} @${width} «${label}»: window on the screen ${withFix[0]}; boxes ${withFix.length}; different on the screen with/without the fix: ${different}; page scroll under the window ${scrollWithout} (without) → ${scrollWith} (with); reverted ${JSON.stringify(reverted)}`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
