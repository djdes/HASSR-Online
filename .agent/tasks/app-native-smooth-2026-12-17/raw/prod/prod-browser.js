// Browser checks on wesetup.ru after the deploy of #605 (public screens only, no login).
// The page-to-page transition (AC9) and lite mode (AC8) on the production build, the offline
// screen the app keeps a copy of (AC3), and how the screens look.
//
// The outbound proxy of this cloud session is unreliable for the browser: it cuts large files and
// sometimes answers with its own «upstream request failed» page. So every GET to wesetup.ru is
// made with curl (with the browser's headers, retried on a proxy failure) and handed to the page
// unchanged; static files are fetched once. The service worker is blocked so that every request
// goes through this path.
// Usage: node prod-browser.js <cacheDir> <outFile.json> <shotsDir>
// The preinstalled Playwright that matches the preinstalled browser (the repo pins another version).
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const [CACHE_DIR, OUT, SHOTS] = process.argv.slice(2);
const BASE = 'https://wesetup.ru';
const APP_UA = 'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const SKIP_HEADERS = new Set(['host', 'content-length', 'accept-encoding', 'connection', 'cookie']);
const staticCache = new Map();
let seq = 0;
const stats = { fetched: 0, retried: 0, failed: [] };

function curlOnce(url, headers) {
  const base = path.join(CACHE_DIR, `req-${process.pid}-${(seq += 1)}`);
  const args = ['-s', '-m', '120', '-o', `${base}.body`, '-w', '%{http_code}\t%{content_type}'];
  for (const [name, value] of Object.entries(headers)) {
    if (!SKIP_HEADERS.has(name.toLowerCase())) args.push('-H', `${name}: ${value}`);
  }
  args.push(url);
  return new Promise((resolve) => {
    execFile('curl', args, (_err, stdout) => {
      const [code, type] = String(stdout || '').split('\t');
      let body = null;
      try { body = fs.readFileSync(`${base}.body`); } catch { /* no body */ }
      fs.rmSync(`${base}.body`, { force: true });
      resolve({ status: Number(code) || 0, contentType: type || undefined, body });
    });
  });
}

async function curlRetry(url, headers) {
  for (let i = 1; i <= 5; i += 1) {
    const r = await curlOnce(url, headers);
    const proxyFailure = !r.status || r.status >= 502 || !r.body
      || (r.body.length < 400 && /upstream request failed/i.test(r.body.toString()));
    if (!proxyFailure) {
      stats.fetched += 1;
      return r;
    }
    stats.retried += 1;
    await new Promise((res) => setTimeout(res, 1000 * i));
  }
  stats.failed.push(url.replace(BASE, ''));
  return null;
}

// Runs before the page's own scripts. `__wesetupDevice` is what the app sets from the device
// class (lite on 2–3 GB tablets). The outgoing page records whether a transition was offered
// (pageswap; the page's own gate then keeps or skips it), the incoming one what became of it.
function initScript(lite) {
  return `
    window.__wesetupDevice = { lite: ${lite} };
    const add = (entry) => {
      try {
        const list = JSON.parse(sessionStorage.getItem('vt-log') || '[]');
        list.push(entry);
        sessionStorage.setItem('vt-log', JSON.stringify(list));
      } catch (e) { /* not a page of the site */ }
    };
    const where = () => ({ path: location.pathname, lite: document.documentElement.hasAttribute('data-lite') });
    addEventListener('pageswap', (e) => add({ ...where(), event: 'pageswap', transition: e.viewTransition ? 'offered' : 'none' }));
    addEventListener('pagereveal', (e) => {
      const t = e.viewTransition;
      if (!t) return add({ ...where(), event: 'pagereveal', transition: 'none' });
      t.ready.then(
        () => add({ ...where(), event: 'pagereveal', transition: 'ran' }),
        () => add({ ...where(), event: 'pagereveal', transition: 'skipped' }),
      );
    });`;
}

async function run(browser, name, { viewport, lite, mobile }) {
  for (let i = 1; i <= 3; i += 1) {
    const ctx = await browser.newContext({
      viewport, userAgent: APP_UA, locale: 'ru-RU', hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block',
    });
    const errors = [];
    try {
      await ctx.addInitScript(initScript(lite));
      await ctx.route((url) => url.origin === BASE, async (route) => {
        const req = route.request();
        if (req.method() !== 'GET') return route.continue();
        const url = req.url();
        const isStatic = url.includes('/_next/static/');
        if (isStatic && staticCache.has(url)) return route.fulfill(staticCache.get(url));
        const r = await curlRetry(url, await req.allHeaders());
        if (!r) return route.abort();
        const response = { status: r.status, contentType: r.contentType, body: r.body };
        if (isStatic && r.status === 200) staticCache.set(url, response);
        return route.fulfill(response);
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(90000);
      page.on('pageerror', (e) => errors.push(String(e.message).split('\n')[0]));

      await page.goto(BASE + '/mini/login', { waitUntil: 'load' });
      await page.waitForTimeout(1500);
      const first = await page.evaluate(() => ({
        app: document.documentElement.getAttribute('data-wesetup-app'),
        lite: document.documentElement.hasAttribute('data-lite'),
        viewTransitionsSupported: typeof document.startViewTransition === 'function',
      }));
      if (first.app !== 'android') throw new Error(`/mini/login is not the site's page (data-wesetup-app=${first.app})`);
      await page.screenshot({ path: path.join(SHOTS, `${name}-login.png`) });

      // A same-origin navigation, as when a button leads to the next screen.
      await page.evaluate(() => location.assign('/mini-offline'));
      await page.waitForURL('**/mini-offline', { waitUntil: 'load' });
      await page.waitForFunction(() => !/Открываем/.test(document.body.innerText || ''), null, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(SHOTS, `${name}-offline.png`) });
      const transitions = await page.evaluate(() => JSON.parse(sessionStorage.getItem('vt-log') || '[]'));
      const offline = await page.evaluate(() => ({
        title: document.title,
        text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 170),
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      log(name, 'ok, attempt', i);
      return { ok: true, attempt: i, viewport, liteRequested: lite, first, transitions, offline, pageErrors: errors };
    } catch (e) {
      const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
      log(name, 'failed, attempt', i, msg);
      if (i === 3) return { ok: false, error: msg, pageErrors: errors };
    } finally {
      await ctx.close();
    }
  }
  return { ok: false };
}

(async () => {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const browser = await chromium.launch();
  const results = { checkedAt: new Date().toISOString(), base: BASE };
  try {
    results.tablet = await run(browser, 'prod-tablet', { viewport: { width: 1280, height: 800 }, lite: false, mobile: false });
    results.tabletLite = await run(browser, 'prod-tablet-lite', { viewport: { width: 1280, height: 800 }, lite: true, mobile: false });
    results.phone = await run(browser, 'prod-phone', { viewport: { width: 390, height: 844 }, lite: false, mobile: true });
  } finally {
    await browser.close();
  }
  results.requests = stats;
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2) + '\n');
  log('written', OUT);
})();
