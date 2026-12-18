// AC8/AC9 evidence: lite flag, page-to-page transition, frame timing with CPU x6.
// Usage: node perf.js [baseUrl]
const { chromium } = require("playwright");
const fs = require("fs");
const { execSync } = require("child_process");

const OUT = "/tmp/claude-0/s/680583998125/scratchpad/smooth";
const BASE = process.argv[2] || "http://localhost:3000";
const pass = fs.readFileSync("/tmp/claude-0/s/680583998125/scratchpad/demo-pass.txt", "utf8").trim();
const UA =
  "Mozilla/5.0 (Linux; Android 11; T10 Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)";
const LITE_DEVICE = "window.__wesetupDevice=Object.freeze({ram:2.8,cores:4,lowRam:false,lite:true});";
const STRONG_DEVICE = "window.__wesetupDevice=Object.freeze({ram:7.5,cores:8,lowRam:false,lite:false});";

// Records the transition of every page: did it run, which layers moved, for how long.
const VT_PROBE = `(() => {
  window.__vt = { reveal: "none", anims: [] };
  addEventListener("pagereveal", (e) => {
    const t = e.viewTransition;
    if (!t) return;
    window.__vt.reveal = "started";
    t.ready.then(
      () => {
        window.__vt.reveal = "ran";
        window.__vt.anims = document.getAnimations()
          .filter((a) => a.effect && a.effect.pseudoElement)
          .map((a) => ({ pseudo: a.effect.pseudoElement, duration: a.effect.getTiming().duration, name: a.animationName || null }));
      },
      (err) => { window.__vt.reveal = "skipped:" + (err && err.name); },
    );
  });
})();`;

// Every document: was the kiosk dock already in the HTML at DOMContentLoaded; LoAF since the
// document started (buffered), first contentful paint.
const DOC_PROBE = `(() => {
  window.__doc = { dockAtDcl: null, loaf: [] };
  document.addEventListener("DOMContentLoaded", () => {
    window.__doc.dockAtDcl = !!document.querySelector("[data-kiosk-dock]");
  });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__doc.loaf.push({ start: +e.startTime.toFixed(0), duration: +e.duration.toFixed(0), blocking: +(e.blockingDuration || 0).toFixed(0) });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch (e) {}
})();`;

// Frame timing in the page: rAF intervals and Long Animation Frames.
const FRAME_PROBE = `(() => {
  window.__frames = { start: 0, stamps: [], loaf: [] };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__frames.loaf.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration || 0, renderStart: e.renderStart || 0 });
    }).observe({ type: "long-animation-frame", buffered: false });
  } catch (e) { window.__frames.noLoaf = String(e); }
  window.__frameRecord = () => {
    window.__frames.start = performance.now();
    window.__frames.stamps = [];
    window.__frames.loaf = window.__frames.loaf.filter(() => false);
    const tick = (t) => { if (window.__frames.stop) return; window.__frames.stamps.push(t); requestAnimationFrame(tick); };
    window.__frames.stop = false;
    requestAnimationFrame(tick);
  };
  window.__frameStop = () => { window.__frames.stop = true; };
})();`;

function summarize(frames) {
  const s = frames.stamps;
  const gaps = [];
  for (let i = 1; i < s.length; i++) gaps.push(s[i] - s[i - 1]);
  gaps.sort((a, b) => a - b);
  const q = (p) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] : null);
  const loaf = frames.loaf.filter((e) => e.start >= frames.start);
  return {
    frames: s.length,
    p50: q(0.5) && +q(0.5).toFixed(1),
    p95: q(0.95) && +q(0.95).toFixed(1),
    max: gaps.length ? +gaps[gaps.length - 1].toFixed(1) : null,
    over50ms: gaps.filter((g) => g > 50).length,
    loafCount: loaf.length,
    loafTotalMs: +loaf.reduce((a, e) => a + e.duration, 0).toFixed(0),
    loafBlockingMs: +loaf.reduce((a, e) => a + e.blocking, 0).toFixed(0),
    loafMaxMs: loaf.length ? +Math.max(...loaf.map((e) => e.duration)).toFixed(0) : 0,
  };
}

async function enrollTablet(browser) {
  const mgr = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ru-RU" });
  const page = await mgr.newPage();
  page.setDefaultTimeout(240000);
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.fill("#email", "demo-screenshots@wesetup.local");
  await page.fill("#password", pass);
  await page.click("form:has(#password) button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const claim = await page.evaluate(async () => {
    const res = await fetch("/api/kiosk/enroll?origin=" + encodeURIComponent(location.origin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Планшет для замера", buildingIds: [] }),
    });
    return (await res.json()).claimUrl;
  });
  await mgr.close();
  const tab = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "ru-RU", userAgent: UA });
  const t = await tab.newPage();
  t.setDefaultTimeout(240000);
  await t.goto(claim, { waitUntil: "domcontentloaded" });
  await t.goto(BASE + "/mini/kiosk", { waitUntil: "domcontentloaded" });
  await t.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
  // Warm every route used below (dev server compiles on first hit).
  for (const p of ["/mini/kiosk/inspection", "/mini/kiosk/settings", "/mini/kiosk"]) {
    await t.goto(BASE + p, { waitUntil: "load" });
    await t.waitForSelector('[data-testid="kiosk-dock"]', { timeout: 180000 });
    await t.waitForTimeout(1500);
  }
  await t.goto(BASE + HUB, { waitUntil: "load" });
  await t.waitForSelector('[data-testid="kiosk-dock"]', { timeout: 180000 });
  const state = await tab.storageState();
  fs.writeFileSync(OUT + "/tablet-state.json", JSON.stringify(state));
  // Raw HTML of the kiosk home and the QR page as the tablet gets them: where the dock and the
  // render-blocking «expect» link sit.
  for (const [name, path] of [["kiosk", "/mini/kiosk"], ["qr", HUB]]) {
    const res = await tab.request.get(BASE + path, { headers: { "user-agent": UA } });
    const html = await res.text();
    const headEnd = html.indexOf("</head>");
    const expectAt = html.indexOf('rel="expect"');
    const dockAt = html.indexOf('id="kiosk-dock"');
    const raw = (globalThis.__raw = globalThis.__raw || {});
    raw[name] = { status: res.status(), bytes: html.length, headEnd, expectAt, expectInHead: expectAt > 0 && expectAt < headEnd, dockAt, dockCount: (html.match(/id="kiosk-dock"/g) || []).length, hiddenSegmentBeforeDock: /<div hidden id="S:\d+">/.test(html.slice(0, dockAt > 0 ? dockAt : 0)) };
  }
  await tab.close();
  return state;
}

async function openMode(browser, state, mode, viewport) {
  const ctx = await browser.newContext({ viewport, locale: "ru-RU", userAgent: UA, storageState: state, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: (mode === "lite" ? LITE_DEVICE : STRONG_DEVICE) + VT_PROBE + FRAME_PROBE + DOC_PROBE });
  const page = await ctx.newPage();
  page.setDefaultTimeout(240000);
  return { ctx, page };
}

async function waitVt(page) {
  await page.waitForFunction(() => window.__vt && window.__vt.reveal !== "started", null, { timeout: 15000 }).catch(() => {});
  return page.evaluate(() => window.__vt);
}

async function scrollRun(page, cdp) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.evaluate(() => window.__frameRecord());
  for (let i = 0; i < 24; i++) {
    await page.mouse.wheel(0, i < 12 ? 120 : -120);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__frameStop());
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return summarize(await page.evaluate(() => window.__frames));
}

async function clientNavRun(page, cdp) {
  // Dock «Проверка» → client-side navigation inside the kiosk (template fade).
  await page.goto(BASE + "/mini/kiosk", { waitUntil: "load" });
  await page.waitForSelector('[data-testid="kiosk-dock"]');
  await page.waitForTimeout(1500);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.evaluate(() => window.__frameRecord());
  await page.click('[data-testid="kiosk-dock-inspection"]');
  await page.waitForURL((u) => u.pathname.endsWith("/inspection"));
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__frameStop());
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return summarize(await page.evaluate(() => window.__frames));
}

const HUB = fs.readFileSync(OUT + "/hub-path.txt", "utf8").trim();

async function docReport(page) {
  return page.evaluate(() => {
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    const nav = performance.getEntriesByType("navigation")[0];
    const vt = window.__vt || {};
    const layers = [...new Set((vt.anims || []).map((a) => a.pseudo.replace(/^::view-transition-(group|image-pair|old|new)/, "$1")))];
    return {
      path: location.pathname,
      transition: vt.reveal,
      layers,
      dockOldAndNew: ["old(wesetup-dock)", "new(wesetup-dock)"].map((k) => (vt.anims || []).some((a) => a.pseudo === "::view-transition-" + k)),
      rootAnims: (vt.anims || []).filter((a) => /\((root)\)$/.test(a.pseudo)).map((a) => a.pseudo + " " + a.name + " " + a.duration + "ms"),
      dockAtDcl: window.__doc && window.__doc.dockAtDcl,
      fcpMs: fcp ? +fcp.startTime.toFixed(0) : null,
      domContentLoadedMs: nav ? +nav.domContentLoadedEventEnd.toFixed(0) : null,
      loadMs: nav ? +nav.loadEventEnd.toFixed(0) : null,
      loafCount: window.__doc ? window.__doc.loaf.length : null,
      loafMaxMs: window.__doc && window.__doc.loaf.length ? Math.max(...window.__doc.loaf.map((e) => e.duration)) : 0,
      liteFlag: document.documentElement.hasAttribute("data-lite"),
    };
  });
}

async function qrLoopRun(page, cdp, mode) {
  await page.goto(BASE + "/mini/kiosk", { waitUntil: "load" });
  await page.waitForSelector('[data-testid="kiosk-dock"]');
  await page.waitForTimeout(1500);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  const out = {};
  // As the scanner does after reading a sticker: a full navigation to the QR page.
  await page.evaluate((href) => location.assign(href), HUB);
  await page.waitForURL((u) => u.pathname.startsWith("/journal-fill/"));
  await page.waitForLoadState("load");
  await waitVt(page);
  await page.waitForTimeout(1500);
  out.toQrPage = await docReport(page);
  out.qrFlags = await page.evaluate(() => {
    const bar = document.querySelector(".kd-bar");
    return bar ? { backdrop: getComputedStyle(bar).backdropFilter, vtName: getComputedStyle(bar).viewTransitionName } : null;
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await page.screenshot({ path: `${OUT}/qr-hub-${mode}.png` });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  // Dock «Домой» on the QR page: a plain link back to the kiosk home.
  await page.click('[data-testid="kiosk-dock-home"]');
  await page.waitForURL((u) => u.pathname === "/mini/kiosk");
  await page.waitForLoadState("load");
  await waitVt(page);
  await page.waitForTimeout(1500);
  out.backHome = await docReport(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return out;
}

(async () => {
  const browser = await chromium.launch();
  const r = { base: BASE, chromium: browser.version(), when: new Date().toISOString() };
  try {
    const state = await enrollTablet(browser);
    r.rawHtml = globalThis.__raw;
    for (const mode of ["full", "lite"]) {
      const res = (r[mode] = {});
      const { ctx, page } = await openMode(browser, state, mode, { width: 1280, height: 800 });
      const cdp = await ctx.newCDPSession(page);
      await page.goto(BASE + "/mini/kiosk", { waitUntil: "load" });
      await page.waitForSelector('[data-testid="kiosk-dock"]');
      await page.waitForTimeout(1500);
      res.flags = await page.evaluate(() => {
        const html = document.documentElement;
        const dock = document.querySelector("[data-kiosk-dock] > div");
        const bar = document.querySelector(".mini-topbar");
        return {
          lite: html.hasAttribute("data-lite"),
          app: html.getAttribute("data-wesetup-app"),
          dockBackdrop: dock && getComputedStyle(dock).backdropFilter,
          dockVtName: dock && getComputedStyle(dock).viewTransitionName,
          topbarVtName: bar && getComputedStyle(bar).viewTransitionName,
        };
      });
      await page.screenshot({ path: `${OUT}/kiosk-home-${mode}.png` });
      // Full navigation (as after a QR scan: location.assign) → cross-document transition.
      await page.evaluate(() => location.assign("/mini/kiosk/inspection"));
      await page.waitForURL((u) => u.pathname.endsWith("/inspection"));
      await page.waitForSelector('[data-testid="kiosk-dock"]');
      res.fullNavigation = await waitVt(page);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `${OUT}/kiosk-inspection-${mode}.png` });
      // Scrolling the inspection page with CPU x6.
      const scrollable = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
      res.scrollableBy = scrollable;
      res.scroll = await scrollRun(page, cdp);
      res.clientNav = await clientNavRun(page, cdp);
      res.qrLoop = await qrLoopRun(page, cdp, mode);
      await ctx.close();
    }
  } catch (e) {
    r.error = String((e && e.stack) || e).slice(0, 2000);
  } finally {
    fs.writeFileSync(`${OUT}/perf-results.json`, JSON.stringify(r, null, 2));
    await browser.close();
    console.log(JSON.stringify(r, null, 2));
  }
})();
