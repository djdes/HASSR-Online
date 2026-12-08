// Before/after pictures for the report: each page on a phone (390 px) as built, and in the same tab
// with the fix taken away (revert-inpage.js). The demo account's consent sheet is hidden for the picture.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const changed = JSON.parse(fs.readFileSync(path.join(__dirname, 'changed-classes.json'), 'utf8')).filter((c) => c.inBase === 0 && !/^fixed /.test(c.cls)).map((c) => c.cls);
const OLD_RULES = '@media (max-width: 767px) { .app-shell main .grid.lg\\:grid-cols-2, .app-shell main .grid.md\\:grid-cols-2 { grid-template-columns: 1fr !important; } } @media (max-width: 389px) { .app-shell main .grid.grid-cols-2:not(.no-mobile-shrink) { grid-template-columns: 1fr !important; } }';
const REVERT = `(${fs.readFileSync(path.join(__dirname, 'revert-inpage.js'), 'utf8').trim().replace(/^\/\/.*$/gm, '')})`;
const HIDE = `(() => { for (const e of document.querySelectorAll('body *')) { const cs = getComputedStyle(e); if (cs.position !== 'fixed') continue; const r = e.getBoundingClientRect(); if (r.width >= innerWidth * 0.3 && r.height >= innerHeight * 0.08) e.style.display = 'none'; } })()`;
// name, route, auth, selector of the element to bring into view, height of the picture
const PAGES = [
  ['points', '/journals/points', 'auth-demo.json', '[data-point-journals]', 420],
  ['settings', '/settings', 'auth-demo.json', 'text:Основная сфера', 300],
  ['plans', '/plans/new', 'auth-demo.json', 'main div.flex.flex-wrap.items-end.gap-2', 260],
  ['haccp-group', '/settings/haccp-group', 'auth-demo.json', '[data-testid="haccp-group-edit"]', 260],
  ['pipeline', '/settings/journal-pipelines/hygiene', 'auth-demo.json', 'main input.h-10.flex-1', 300],
  ['pest', '/production-control/sanitation/pest-control', 'auth-demo.json', 'main ul.grid li', 410],
  ['reestr-po', '/reestr-po', null, 'ol.list-decimal', 420],
];
(async () => {
  const browser = await chromium.launch();
  for (const [name, route, auth, selector, height] of PAGES.filter((p) => !process.argv[2] || p[0] === process.argv[2])) {
    const ctx = await browser.newContext({ ...(auth ? { storageState: auth } : {}), viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:3111${route}`, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(2000);
    await page.evaluate(HIDE);
    const shot = async (file) => {
      const lift = name === 'pipeline' ? 170 : 90;
      const top = await page.evaluate(([sel, lift]) => { const el = sel.startsWith('text:') ? [...document.querySelectorAll('main div, main label, main span')].reverse().find((e) => (e.innerText || '').trim() === sel.slice(5)) : document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -lift); return Math.max(0, el.getBoundingClientRect().top - lift); }, [selector, lift]);
      if (top === null) { console.log(name, 'element not found'); return; }
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(__dirname, 'shots', file), clip: { x: 0, y: top, width: 390, height } });
    };
    await shot(`${name}-after.png`);
    const reverted = await page.evaluate(`${REVERT}(${JSON.stringify(changed)}, ${JSON.stringify(OLD_RULES)})`);
    await page.waitForTimeout(300);
    await shot(`${name}-before.png`);
    console.log(name, JSON.stringify(reverted));
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
