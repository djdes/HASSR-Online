const { chromium } = require('playwright');
const fs = require('fs');
const code = fs.readFileSync(process.argv[2], 'utf8');
const css = `:root{--kiosk-dock-h:112px}
html[data-s-kiosk-dock]{--kiosk-dock-offset:var(--kiosk-dock-h)}
.bar{position:sticky;bottom:calc(var(--kiosk-dock-offset,0px) + 0.5rem)}`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  // A page without the dock, then the dock appears later (client render after the cookie check).
  await p.setContent(`<!doctype html><html><head><script>${code}</script><style>${css}</style></head><body><main><div class="bar">bar</div></main></body></html>`);
  const before = await p.evaluate(() => ({ flag: document.documentElement.hasAttribute('data-s-kiosk-dock'), bottom: getComputedStyle(document.querySelector('.bar')).bottom }));
  await p.evaluate(() => { const n = document.createElement('nav'); n.setAttribute('data-kiosk-dock', ''); document.body.appendChild(n); });
  await p.waitForTimeout(50);
  const after = await p.evaluate(() => ({ flag: document.documentElement.hasAttribute('data-s-kiosk-dock'), bottom: getComputedStyle(document.querySelector('.bar')).bottom }));
  await p.evaluate(() => document.querySelector('[data-kiosk-dock]').remove());
  await p.waitForTimeout(50);
  const removed = await p.evaluate(() => document.documentElement.hasAttribute('data-s-kiosk-dock'));
  // Parsed with the page (server-rendered dock).
  await p.setContent(`<!doctype html><html><head><script>${code}</script><style>${css}</style></head><body><div class="bar">bar</div><nav data-kiosk-dock></nav></body></html>`);
  const ssr = await p.evaluate(() => ({ flag: document.documentElement.hasAttribute('data-s-kiosk-dock'), bottom: getComputedStyle(document.querySelector('.bar')).bottom }));
  console.log(JSON.stringify({ before, after, removed, ssr }));
  await b.close();
})();
