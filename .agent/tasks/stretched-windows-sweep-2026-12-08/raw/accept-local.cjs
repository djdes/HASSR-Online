// LOCAL test database only (http://localhost:3111): accept the «Мы обновили условия» sheet for the seeded demo
// manager, so that buttons of the cabinet open their own windows instead of being covered by the sheet.
// Never run against production: the base URL is fixed to localhost.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ storageState: 'auth-demo.json', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3111/home', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  console.log('sheet before:', await page.locator('[data-testid="legal-update-modal"]').count());
  const res = await page.evaluate(async () => { const r = await fetch('/api/legal/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true }) }); return [r.status, (await r.text()).slice(0, 200)]; });
  console.log('accept:', JSON.stringify(res));
  await page.goto('http://localhost:3111/home', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  console.log('sheet after:', await page.locator('[data-testid="legal-update-modal"]').count());
  await ctx.storageState({ path: 'auth-demo.json' });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
