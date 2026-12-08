// Signs in on the local dev server and saves the session for the sweep.
const { chromium } = require('playwright');
const [,, email, password, out] = process.argv;
const base = process.env.BASE || 'http://localhost:3111';
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${base}/login`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(2500);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#password').press('Enter');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 180000 });
  await page.waitForTimeout(1500);
  console.log('signed in, now at', page.url());
  await context.storageState({ path: out });
  await browser.close();
})().catch((error) => { console.error(String(error).split('\n').slice(0, 4).join('\n')); process.exit(1); });
