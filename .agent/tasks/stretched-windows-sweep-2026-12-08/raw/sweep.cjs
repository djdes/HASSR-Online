// Truncation stress sweep.
//   node sweep.cjs <routes.txt> <out.jsonl>
// env: BASE, AUTH (storage state), WIDTHS (default "390,1440"), DIALOGS=1 to also
// open every dialog a button on the page opens, MAX_CLICKS (default 30), BUTTON_ROOT (e.g. main).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const base = process.env.BASE || 'http://localhost:3111';
const routes = fs.readFileSync(process.argv[2], 'utf8').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
const outFile = process.argv[3];
const widths = (process.env.WIDTHS || '390,1440').split(',').map(Number);
const withDialogs = process.env.DIALOGS === '1';
const maxClicks = Number(process.env.MAX_CLICKS || 30);
// BUTTON_ROOT=main: click only buttons of the page itself (the shell's own buttons — menu, notifications,
// contacts — are the same on every page and are covered by one run without it).
const buttonRoot = process.env.BUTTON_ROOT || '';
const stress = fs.readFileSync(path.join(__dirname, 'stress-inpage.js'), 'utf8');
const stressFn = `(${stress.trim().replace(/^\/\/.*$/gm, '')})`;
// What the right edge cuts on the content as it is (no text injected).
const cutFn = `(${fs.readFileSync(path.join(__dirname, 'cut-inpage.js'), 'utf8').trim().replace(/^\/\/.*$/gm, '')})`;
const runCut = (page, scopeSelector) => page.evaluate(`${cutFn}(${JSON.stringify(scopeSelector)})`).catch((error) => ({ error: String(error).slice(0, 160) }));
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const useProxy = proxy && !/localhost|127\.0\.0\.1/.test(base);

const out = fs.createWriteStream(outFile, { flags: 'a' });
const write = (row) => out.write(`${JSON.stringify(row)}\n`);
const seenShellTriggers = new Set();
const visited = new Set();

// Wait until client-side redirects are over: the address stays the same for two checks in a row.
async function settle(page) {
  const pause = Number(process.env.SETTLE || 1200);
  let last = '';
  for (let i = 0; i < 8; i += 1) {
    await page.waitForLoadState('load', { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(pause);
    const now = page.url();
    if (now === last) return;
    last = now;
  }
}

async function waitForServer() {
  // a remote site is not ours to wait for: one short pause, then retry
  if (useProxy || !/localhost|127\.0\.0\.1/.test(base)) { await new Promise((resolve) => setTimeout(resolve, 3000)); return; }
  for (let i = 0; i < 90; i += 1) {
    const ok = await fetch(`${base}/api/build-info`).then((r) => r.status < 500, () => false);
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

// AB=1: after the normal probe the fix is taken away on the same page (the class the
// change added is removed from the elements it was added to, the old phone rule is put
// back) and the probe runs again: what comes back is what the page did before the change.
const ab = process.env.AB === '1';
const changed = ab ? JSON.parse(fs.readFileSync(path.join(__dirname, 'changed-classes.json'), 'utf8')).filter((c) => c.inBase === 0 && !/^fixed /.test(c.cls)).map((c) => c.cls) : [];
const OLD_RULES = '@media (max-width: 767px) { .app-shell main .grid.lg\\:grid-cols-2, .app-shell main .grid.md\\:grid-cols-2 { grid-template-columns: 1fr !important; } } @media (max-width: 389px) { .app-shell main .grid.grid-cols-2:not(.no-mobile-shrink) { grid-template-columns: 1fr !important; } }';
const REVERT = `(${fs.readFileSync(path.join(__dirname, 'revert-inpage.js'), 'utf8').trim().replace(/^\/\/.*$/gm, '')})`;
const RESTORE = `(() => {
  for (const el of document.querySelectorAll('[data-ab-class]')) { el.setAttribute('class', el.getAttribute('data-ab-class')); el.removeAttribute('data-ab-class'); }
  for (const style of document.querySelectorAll('style[data-ab]')) style.remove();
})()`;
const BOXES = `((selector) => {
  const root = selector ? document.querySelector(selector) : (document.querySelector('main') || document.body);
  const boxes = [];
  if (!root) return boxes;
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    boxes.push(el.tagName.toLowerCase() + ' ' + Math.round(r.x) + ',' + Math.round(r.y + window.scrollY) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }
  return boxes;
})`;
// Boxes are compared with animations and transitions switched off: a bar that is still
// growing or a picture that "breathes" would differ between two snapshots by itself.
const FREEZE = `(() => { const style = document.createElement('style'); style.setAttribute('data-ab', ''); style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }'; document.head.appendChild(style); })()`;
async function abProbe(page, scopeSelector) {
  await page.evaluate(FREEZE);
  await page.waitForTimeout(150);
  const withFix = await page.evaluate(`${BOXES}(${JSON.stringify(scopeSelector)})`);
  const cutWithFix = await runCut(page, scopeSelector);
  const reverted = await page.evaluate(`${REVERT}(${JSON.stringify(changed)}, ${JSON.stringify(OLD_RULES)})`);
  await page.waitForTimeout(200);
  try {
    const withoutFix = await page.evaluate(`${BOXES}(${JSON.stringify(scopeSelector)})`);
    const cut = await runCut(page, scopeSelector);
    const result = await runStress(page, scopeSelector);
    let firstDifference = null;
    if (withFix.length !== withoutFix.length) firstDifference = `number of boxes ${withoutFix.length} → ${withFix.length}`;
    else { const i = withFix.findIndex((box, index) => box !== withoutFix[index]); if (i >= 0) firstDifference = `#${i}: ${withoutFix[i]} → ${withFix[i]}`; }
    return { reverted, boxes: withFix.length, sameLayout: firstDifference === null, firstDifference, cutWithFix, cut, probed: result.probed, findings: result.findings };
  } finally {
    await page.evaluate(RESTORE).catch(() => {});
  }
}

async function runStress(page, scopeSelector) {
  return page.evaluate(`${stressFn}(${JSON.stringify(scopeSelector)})`);
}

const BUTTONS = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.pointerEvents !== 'none'; };
  return [...document.querySelectorAll(${JSON.stringify(buttonRoot ? `${buttonRoot} button, ${buttonRoot} [role=button]` : 'button, [role=button]')})].filter((el) => visible(el) && !el.disabled && el.getAttribute('type') !== 'submit' && !el.closest('[role=dialog]') && !el.closest('form') && !['switch', 'checkbox', 'tab', 'radio', 'combobox', 'option', 'menuitem'].includes(el.getAttribute('role') || ''));
})()`;

async function dialogsOf(page) {
  return page.evaluate(() => [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length);
}

async function closeDialogs(page) {
  for (let i = 0; i < 4; i += 1) {
    if (!(await dialogsOf(page)) && !(await page.evaluate(() => document.querySelectorAll('[role=menu], [role=listbox], [data-radix-popper-content-wrapper]').length))) return true;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
  return !(await dialogsOf(page));
}

async function sweepDialogs(page, route, width, target) {
  const list = await page.evaluate(`${BUTTONS}.map((el, i) => ({ i, text: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60), cls: (el.getAttribute('class') || '').slice(0, 60), shell: Boolean(el.closest('nav, aside, header, footer')) }))`);
  let clicks = 0;
  for (const item of list) {
    if (clicks >= maxClicks) break;
    if (/выйти|выход|logout|sign out|удал|архив|сохран|отправ|примен|подтверд|оплат|отключ|включ|сброс|очист|закрыть смену|завершить|импорт|синхрон/i.test(item.text)) continue;
    const signature = `${item.shell ? '' : route}|${item.text}|${item.cls}`;
    if (seenShellTriggers.has(signature)) continue;
    seenShellTriggers.add(signature);
    clicks += 1;
    const handle = await page.evaluateHandle(`${BUTTONS}[${item.i}]`);
    const el = handle.asElement();
    if (!el) continue;
    await el.click({ timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(500);
    if (new URL(page.url()).pathname !== new URL(target).pathname) {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => {});
      await settle(page);
      continue;
    }
    if (await dialogsOf(page)) {
      await page.waitForTimeout(350);
      const info = await page.evaluate(() => {
        const all = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter((d) => d.getBoundingClientRect().width > 0);
        const d = all[all.length - 1];
        all.forEach((x) => x.removeAttribute('data-stress-scope'));
        d.setAttribute('data-stress-scope', '1');
        const cs = getComputedStyle(d);
        return { desc: `${d.tagName.toLowerCase()}[${d.getAttribute('data-slot') || d.getAttribute('data-testid') || ''}].${(d.getAttribute('class') || '').replace(/\s+/g, ' ').slice(0, 200)}`, display: cs.display, cols: cs.gridTemplateColumns, title: (d.querySelector('h1, h2, h3, [data-slot=dialog-title]')?.textContent || '').trim().slice(0, 80), baseline: d.scrollWidth > d.clientWidth + 1 ? [d.scrollWidth, d.clientWidth] : null };
      });
      const cut = await runCut(page, '[data-stress-scope="1"]');
      const result = await runStress(page, '[data-stress-scope="1"]').catch((error) => ({ error: String(error).slice(0, 200), findings: [], probed: 0 }));
      const withoutFix = ab ? await within(90000, abProbe(page, '[data-stress-scope="1"]'), 'A/B probe').catch((error) => ({ error: String(error).slice(0, 160) })) : undefined;
      write({ route, width, scope: 'dialog', trigger: item.text, dialog: info, cut, probed: result.probed, findings: result.findings, error: result.error, withoutFix });
    }
    await closeDialogs(page);
  }
}

// A step that may hang (a page that stopped answering) must not stop the whole sweep.
function within(ms, promise, what) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timeout: ${what} took more than ${ms} ms`)), ms); })]).finally(() => clearTimeout(timer));
}

(async () => {
  const browser = await chromium.launch(useProxy ? { proxy: { server: proxy } } : {});
  // RESUME=1: skip the (route, width) pairs the output file already has a result for.
  const done = new Set();
  if (process.env.RESUME === '1' && fs.existsSync(outFile)) {
    for (const line of fs.readFileSync(outFile, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.scope === 'page' && !row.error) done.add(`${row.width}|${row.route}`);
      if (row.finalPath) visited.add(`${row.width}|${row.finalPath}`);
    }
  }
  // One page per width, every route visited at all widths in a row: the dev
  // server compiles a route once and both measurements run while it is hot.
  const slots = [];
  const open = async (slot) => {
    if (slot.context) await within(10000, slot.context.close(), 'close').catch(() => {});
    slot.context = await browser.newContext({ viewport: { width: slot.width, height: 900 }, deviceScaleFactor: 1, ...(process.env.AUTH ? { storageState: process.env.AUTH } : {}) });
    slot.page = await slot.context.newPage();
    slot.page.on('dialog', (d) => d.dismiss().catch(() => {}));
  };
  for (const width of widths) { const slot = { width }; await open(slot); slots.push(slot); }
  for (const route of routes) {
    for (const slot of slots) {
      const { width } = slot;
      if (done.has(`${width}|${route}`)) continue;
      const target = `${base}${route}`;
      const started = Date.now();
      try {
        let response = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const page = slot.page;
          try {
            response = await within(100000, page.goto(target, { waitUntil: 'domcontentloaded', timeout: 90000 }), 'goto');
            if (response && response.status() >= 500 && attempt < 3) { await waitForServer(); continue; }
            break;
          } catch (error) {
            const text = String(error);
            if (/interrupted by another navigation/.test(text)) { await settle(page); break; }
            // the dev server is restarted under a memory cap, or the tab stopped answering:
            // wait for the server, take a fresh tab and try again
            if (attempt < 3 && /ERR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_ABORTED|ECONNREFUSED|Timeout|ERR_SOCKET|closed|crash/i.test(text)) { await waitForServer(); await open(slot); continue; }
            throw error;
          }
        }
        const page = slot.page;
        await within(120000, settle(page), 'settle');
        const finalPath = new URL(page.url()).pathname;
        const status = response ? response.status() : 0;
        if (finalPath !== new URL(target).pathname && visited.has(`${width}|${finalPath}`)) {
          write({ route, width, scope: 'page', status, finalPath, ms: Date.now() - started, skipped: 'redirect to a page already swept' });
          continue;
        }
        visited.add(`${width}|${finalPath}`);
        let baseline = null;
        let cut = null;
        let result = null;
        for (let attempt = 0; attempt < 3 && !result; attempt += 1) {
          try {
            baseline = await within(20000, page.evaluate(() => { const r = document.documentElement; return r.scrollWidth > r.clientWidth + 1 ? [r.scrollWidth, r.clientWidth] : null; }), 'baseline');
            cut = await within(20000, runCut(page, null), 'cut');
            result = await within(60000, runStress(page, null), 'probe');
          } catch (error) {
            if (attempt === 2) throw error;
            await within(120000, settle(page), 'settle');
          }
        }
        const withoutFix = ab ? await within(90000, abProbe(page, null), 'A/B probe').catch((error) => ({ error: String(error).slice(0, 160) })) : undefined;
        write({ route, width, scope: 'page', status, finalPath, ms: Date.now() - started, baseline, cut, probed: result.probed, findings: result.findings, withoutFix });
        if (withDialogs && status < 400) await sweepDialogs(page, route, width, page.url());
      } catch (error) {
        write({ route, width, scope: 'page', error: String(error).split('\n')[0].slice(0, 200), ms: Date.now() - started });
        await open(slot).catch(() => {});
      }
    }
  }
  await within(15000, browser.close(), 'close').catch(() => {});
  out.end();
  process.exit(0);
})();
