// Measure the form state of the same dialog (must be unchanged by the fix).
const { chromium } = require('playwright');
const base = process.argv[2];
const width = Number(process.argv[3] || 1440);
(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy && !base.includes('localhost') ? { proxy: { server: proxy } } : {});
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(`${base}/journals-info/hygiene`, { waitUntil: 'load', timeout: 90000 });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.waitForTimeout(1500);
    if (await page.locator('#blank-download-email').count()) break;
    if (!page.url().includes('/journals-info/hygiene')) await page.goto(`${base}/journals-info/hygiene`, { waitUntil: 'load', timeout: 90000 });
    await page.locator('[data-testid=blank-download-pdf]').first().click({ timeout: 15000 }).catch(() => {});
    if (await page.locator('#blank-download-email').waitFor({ timeout: 4000 }).then(() => true, () => false)) break;
  }
  await page.waitForTimeout(500);
  console.log(JSON.stringify(await page.evaluate(() => {
    const d = document.querySelector('[data-testid=blank-download-dialog]');
    const r = d.getBoundingClientRect();
    return { box: [Math.round(r.width), Math.round(r.height)], client: d.clientWidth, scroll: d.scrollWidth, cols: getComputedStyle(d).gridTemplateColumns };
  })));
  await browser.close();
})().catch((e) => { console.error(e.message.split('\n')[0]); process.exit(1); });
