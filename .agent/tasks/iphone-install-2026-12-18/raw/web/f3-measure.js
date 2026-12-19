// F3: замер макета экрана «Домой» (шаг 4) на 320/360/390 px.
// Запуск: SHOTS=<папка для снимков> node f3-measure.js [base] > f3-measure.json
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const BASE = process.argv[2] || 'http://localhost:3000';
const ORIGIN = new URL(BASE).origin;
// VIA_CURL=1: every GET to BASE goes through curl with retries (the session proxy
// drops big files at random, and a lost CSS chunk breaks the layout being measured).
const VIA_CURL = process.env.VIA_CURL === '1';
const SKIP = new Set(['host', 'content-length', 'accept-encoding', 'connection', 'cookie']);
const failed = [];
let seq = 0;
function curlOnce(url, headers) {
  const file = path.join(os.tmpdir(), `f3-measure-${process.pid}-${(seq += 1)}.body`);
  const args = ['-s', '-m', '120', '-o', file, '-w', '%{http_code}\t%{content_type}\t%{redirect_url}'];
  for (const [k, v] of Object.entries(headers)) if (!SKIP.has(k.toLowerCase())) args.push('-H', `${k}: ${v}`);
  args.push(url);
  return new Promise((resolve) => execFile('curl', args, (_e, stdout) => {
    const [code, type, location] = String(stdout || '').split('\t');
    let body = null; try { body = fs.readFileSync(file); } catch {}
    fs.rmSync(file, { force: true });
    resolve({ status: Number(code) || 0, contentType: type || undefined, location: location || '', body });
  }));
}
async function curlRetry(url, headers) {
  for (let i = 1; i <= 6; i += 1) {
    const r = await curlOnce(url, headers);
    const redirect = r.status >= 300 && r.status < 400;
    if (r.status && r.status < 502 && (redirect || r.body)) return r;
    await new Promise((res) => setTimeout(res, 1000 * i));
  }
  failed.push(url.replace(ORIGIN, ''));
  return null;
}
async function routeViaCurl(ctx) {
  if (!VIA_CURL) return;
  await ctx.route((u) => u.origin === ORIGIN, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.continue();
    const r = await curlRetry(req.url(), await req.allHeaders());
    if (!r) return route.abort();
    const resp = { status: r.status, contentType: r.contentType, body: r.body ?? Buffer.alloc(0) };
    if (r.location) resp.headers = { location: r.location };
    return route.fulfill(resp);
  });
}
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
(async () => {
  const browser = await chromium.launch();
  const out = {};
  for (const width of [320, 360, 390]) {
    const ctx = await browser.newContext({ userAgent: UA, viewport: { width, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await routeViaCurl(ctx);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/iphone`, { waitUntil: 'domcontentloaded', timeout: 240000 });
    // Measure only once the page's own CSS has applied (the mock grid is a grid).
    await page.waitForFunction(() => {
      const home = document.querySelector('.iphone-home');
      const icon = document.querySelector('.iphone-home-app img');
      return home && getComputedStyle(home).display === 'grid' && icon && icon.complete;
    }, null, { timeout: 180000 });
    await page.waitForTimeout(500);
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
        homeDisplay: getComputedStyle(home).display,
        stylesheets: document.styleSheets.length,
        stepPadding: getComputedStyle(home.closest('[data-iphone-step]')).padding,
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
  if (VIA_CURL) out.curlFailed = failed;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
