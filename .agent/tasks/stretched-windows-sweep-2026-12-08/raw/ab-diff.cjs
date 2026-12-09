// List every box that differs with and without the fix on one page (animations frozen).
// Usage: node ab-diff.cjs <route> <width> [auth.json]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const [route, width, auth] = process.argv.slice(2);
const changed = JSON.parse(fs.readFileSync(path.join(__dirname, 'changed-classes.json'), 'utf8')).filter((c) => c.inBase === 0 && !/^fixed /.test(c.cls)).map((c) => c.cls);
const OLD_RULES = '@media (max-width: 767px) { .app-shell main .grid.lg\\:grid-cols-2, .app-shell main .grid.md\\:grid-cols-2 { grid-template-columns: 1fr !important; } } @media (max-width: 389px) { .app-shell main .grid.grid-cols-2:not(.no-mobile-shrink) { grid-template-columns: 1fr !important; } }';
const REVERT = `(${fs.readFileSync(path.join(__dirname, 'revert-inpage.js'), 'utf8').trim().replace(/^\/\/.*$/gm, '')})`;
const BOXES = `(() => { const root = document.querySelector('main') || document.body; return [root, ...root.querySelectorAll('*')].map((el) => { const r = el.getBoundingClientRect(); return el.tagName.toLowerCase() + '.' + String(el.getAttribute('data-ab-class') || el.getAttribute('class') || '').slice(0, 70) + ' | ' + [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(','); }); })()`;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...(auth ? { storageState: auth } : {}), viewport: { width: Number(width), height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:3111${route}`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
  await page.waitForTimeout(400);
  const withFix = await page.evaluate(BOXES);
  const again = await page.evaluate(BOXES);
  const reverted = await page.evaluate(`${REVERT}(${JSON.stringify(changed)}, ${JSON.stringify(OLD_RULES)})`);
  await page.waitForTimeout(400);
  const without = await page.evaluate(BOXES);
  console.log('reverted', JSON.stringify(reverted), 'boxes', withFix.length, without.length, 'page moves by itself:', withFix.some((b, i) => b !== again[i]));
  let n = 0;
  withFix.forEach((b, i) => { if (b !== without[i] && n < 12) { n += 1; console.log(`#${i}\n  with:    ${b}\n  without: ${without[i]}`); } });
  console.log('different boxes:', withFix.filter((b, i) => b !== without[i]).length);
  const revertedEls = await page.evaluate(`[...document.querySelectorAll('[data-ab-class]')].map((el) => el.tagName.toLowerCase() + ' | ' + el.getAttribute('data-ab-class').slice(0, 160) + ' | value: ' + (el.textContent || '').trim().slice(0, 40))`);
  console.log(revertedEls.join('\n'));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
