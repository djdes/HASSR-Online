// Browser checks for /iphone and the landing QR dialog (AC1–AC6, AC9; AC11 on production).
// Usage: node iphone-browser.js <baseUrl> <outDir>
//   VIA_CURL=1 — every GET to <baseUrl> goes through curl with retries and is handed to the page
//   unchanged (this cloud session's proxy cuts large files and sometimes answers with its own
//   error page); failed loads of other sites (counters) are then not counted as page errors.
// Uses the preinstalled Playwright (the repo pins another version).
const { chromium } = require("/opt/node-tools/node_modules/playwright");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BASE = process.argv[2] || "http://localhost:3000";
const OUT = process.argv[3] || path.join(__dirname, "shots");
fs.mkdirSync(OUT, { recursive: true });
const VIA_CURL = process.env.VIA_CURL === "1";
const ORIGIN = new URL(BASE).origin;
const SKIP_HEADERS = new Set(["host", "content-length", "accept-encoding", "connection", "cookie"]);
const staticCache = new Map();
const curlStats = { fetched: 0, retried: 0, failed: [] };
let curlSeq = 0;

function curlOnce(url, headers) {
  const file = path.join(os.tmpdir(), `iphone-browser-${process.pid}-${(curlSeq += 1)}.body`);
  const args = ["-s", "-m", "120", "-o", file, "-w", "%{http_code}\t%{content_type}\t%{redirect_url}"];
  for (const [name, value] of Object.entries(headers)) {
    if (!SKIP_HEADERS.has(name.toLowerCase())) args.push("-H", `${name}: ${value}`);
  }
  args.push(url);
  return new Promise((resolve) => {
    execFile("curl", args, (_error, stdout) => {
      const [code, type, location] = String(stdout || "").split("\t");
      let body = null;
      try {
        body = fs.readFileSync(file);
      } catch {
        // no body
      }
      fs.rmSync(file, { force: true });
      resolve({ status: Number(code) || 0, contentType: type || undefined, location: location || "", body });
    });
  });
}

async function curlRetry(url, headers) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const r = await curlOnce(url, headers);
    const redirect = r.status >= 300 && r.status < 400;
    const proxyFailure =
      !r.status || r.status >= 502 || (!redirect && !r.body) || (r.body && r.body.length < 400 && /upstream request failed/i.test(r.body.toString()));
    if (!proxyFailure) {
      curlStats.fetched += 1;
      return r;
    }
    curlStats.retried += 1;
    await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
  }
  curlStats.failed.push(url.replace(ORIGIN, ""));
  return null;
}

async function routeViaCurl(ctx) {
  if (!VIA_CURL) return;
  await ctx.route(
    (url) => url.origin === ORIGIN,
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") return route.continue();
      const url = request.url();
      const isStatic = url.includes("/_next/static/");
      if (isStatic && staticCache.has(url)) return route.fulfill(staticCache.get(url));
      const r = await curlRetry(url, await request.allHeaders());
      if (!r) return route.abort();
      const response = { status: r.status, contentType: r.contentType, body: r.body ?? Buffer.alloc(0) };
      if (r.location) response.headers = { location: r.location };
      if (isStatic && r.status === 200) staticCache.set(url, response);
      return route.fulfill(response);
    },
  );
}

/** With VIA_CURL, a counter that failed to load on another site is not an error of the page. */
function countsAsError(text) {
  return !(VIA_CURL && /Failed to load resource/i.test(text));
}

const UA = {
  safari18:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  safari26:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  chromeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/122.0.6261.89 Mobile/15E148 Safari/604.1",
  telegramIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  android:
    "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36",
  androidApp:
    "Mozilla/5.0 (Linux; Android 14; SM-A546B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 WeSetupApp/1.3.1 (android)",
  desktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
};

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** Init script: what a real iPhone has that Chromium does not. */
function deviceInit({ touches, standalone, displayStandalone }) {
  return `(() => {
    ${touches !== undefined ? `Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => ${touches} });` : ""}
    ${standalone ? `Object.defineProperty(Navigator.prototype, "standalone", { get: () => true });` : ""}
    ${
      displayStandalone
        ? `const original = window.matchMedia.bind(window);
           window.matchMedia = (q) => q === "(display-mode: standalone)" ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : original(q);`
        : ""
    }
  })();`;
}

async function state(page) {
  return page.evaluate(() => {
    const visible = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return getComputedStyle(el).display !== "none" && r.width > 0 && r.height > 0;
    };
    const html = document.documentElement;
    return {
      device: html.getAttribute("data-iphone-install"),
      ios26: html.hasAttribute("data-iphone-ios26"),
      theme: document.getElementById("iphone-install")?.getAttribute("data-theme") ?? null,
      guide: visible("[data-iphone-guide]"),
      steps: document.querySelectorAll("[data-iphone-step]").length,
      otherBrowser: visible('[data-iphone-block="ios-other"]'),
      android: visible('[data-iphone-block="android"]'),
      desktop: visible('[data-iphone-block="desktop"]'),
      opening: visible('[data-iphone-block="standalone"]'),
      step1Classic: visible('[data-iphone-step="1"] p[data-iphone-when="classic"]'),
      step1Ios26: visible('[data-iphone-step="1"] p[data-iphone-when="ios26"]'),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      // AC9: cards are fill surfaces without borders, buttons without a coloured glow.
      canvas: getComputedStyle(document.getElementById("iphone-install")).backgroundColor,
      cardBorders: [...document.querySelectorAll("#iphone-install .mini-card")].map((el) => getComputedStyle(el).borderTopColor),
      cardFill: getComputedStyle(document.querySelector("#iphone-install .mini-card")).backgroundColor,
      buttonShadows: [...document.querySelectorAll("#iphone-install .mini-btn-primary, #iphone-install .mini-btn-secondary")].map(
        (el) => getComputedStyle(el).boxShadow,
      ),
      secondaryBorder: getComputedStyle(document.querySelector("#iphone-install .mini-btn-secondary")).borderTopColor,
    };
  });
}

async function main() {
  const browser = await chromium.launch();
  const results = {};
  const problems = [];

  async function visit(name, { ua, context = {}, init = {}, path: urlPath = "/iphone", shot = true, fullPage = true, after }) {
    const ctx = await browser.newContext({ ...PHONE, userAgent: ua, serviceWorkers: "block", ...context });
    await ctx.addInitScript(deviceInit(init));
    await routeViaCurl(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && countsAsError(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`);
    });
    const navigations = [];
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) navigations.push(new URL(f.url()).pathname + new URL(f.url()).search);
    });
    await page.goto(BASE + urlPath, { waitUntil: "domcontentloaded", timeout: 240000 });
    await page.waitForTimeout(1500);
    const result = { url: page.url().replace(BASE, ""), navigations, errors };
    if (!/\/mini/.test(page.url())) Object.assign(result, await state(page));
    if (after) Object.assign(result, await after(page));
    if (shot) await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
    results[name] = result;
    await ctx.close();
    return result;
  }

  // AC4: the right block for each device.
  await visit("iphone-safari18", { ua: UA.safari18 });
  await visit("iphone-safari26", {
    ua: UA.safari26,
    after: async (page) => {
      await page.locator('[data-iphone-step="1"]').screenshot({ path: path.join(OUT, "iphone-safari26-step1.png") });
      return {};
    },
  });
  await visit("ipad-desktop-ua", {
    ua: UA.ipad,
    context: { viewport: { width: 820, height: 1180 }, isMobile: false },
    init: { touches: 5 },
    shot: false,
  });
  await visit("iphone-chrome", {
    ua: UA.chromeIos,
    context: { permissions: ["clipboard-read", "clipboard-write"] },
    after: async (page) => {
      await page.click("[data-iphone-copy]");
      await page.waitForTimeout(400);
      const label = await page.locator("[data-iphone-copy]").innerText();
      const clipboard = await page.evaluate(() => navigator.clipboard.readText().catch((e) => `ERR ${e.message}`));
      await page.locator('[data-iphone-block="ios-other"]').screenshot({ path: path.join(OUT, "iphone-chrome-banner.png") });
      return { copyLabel: label, clipboard };
    },
  });
  await visit("iphone-telegram", { ua: UA.telegramIos, shot: false });
  await visit("android", {
    ua: UA.android,
    after: async (page) => ({
      androidLinks: await page.$$eval('[data-iphone-block="android"] a', (as) => as.map((a) => a.getAttribute("href"))),
    }),
  });
  await visit("desktop", {
    ua: UA.desktop,
    context: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 2 },
    after: async (page) => {
      await page.waitForFunction(() => document.querySelector("[data-iphone-qr]")?.complete, null, { timeout: 60000 });
      return {
        qr: await page.$eval("[data-iphone-qr]", (img) => ({ src: img.getAttribute("src"), naturalWidth: img.naturalWidth })),
        printHref: await page.$eval('[data-iphone-block="desktop"] a[download]', (a) => a.getAttribute("href")),
      };
    },
  });
  // AC9: dark theme and the narrowest phone.
  await visit("iphone-dark", { ua: UA.safari18, context: { colorScheme: "dark" } });
  await visit("iphone-320", { ua: UA.safari18, context: { viewport: { width: 320, height: 640 } }, shot: false });
  // AC1: other languages.
  await visit("iphone-en", { ua: UA.safari18, path: "/en/iphone", shot: false });
  await visit("iphone-uz", { ua: UA.safari18, path: "/uz/iphone" });
  // AC3: launched from the Home Screen → straight to the cabinet.
  await visit("standalone-ios", { ua: UA.safari18, init: { standalone: true }, shot: false });
  await visit("standalone-display-mode", { ua: UA.android, init: { displayStandalone: true }, shot: false });
  await visit("wesetup-app", { ua: UA.androidApp, shot: false });

  // AC5/AC6: landing footer link and the QR dialog iPhone tab.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, userAgent: UA.desktop, serviceWorkers: "block" });
    await routeViaCurl(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 240000 });
    await page.waitForSelector("[data-app-qr-open]", { timeout: 120000 });
    const footerLink = await page.$eval("[data-app-iphone]", (a) => ({ href: a.getAttribute("href"), label: a.getAttribute("aria-label"), text: a.textContent.trim() }));
    // The button works once React hydrates; the dev server can take a while.
    for (let attempt = 0; ; attempt++) {
      await page.click("[data-app-qr-open]");
      try {
        await page.waitForSelector("[data-app-qr-dialog]", { timeout: 3000 });
        break;
      } catch (error) {
        if (attempt >= 40) throw error;
      }
    }
    const tabs = await page.$$eval("[data-app-qr-target]", (els) => els.map((e) => e.textContent.trim()));
    await page.click('[data-app-qr-target="iphone"]');
    await page.waitForFunction(() => document.querySelector("[data-app-qr-image]")?.getAttribute("src")?.includes("/iphone"));
    await page.waitForFunction(() => document.querySelector("[data-app-qr-image]")?.complete);
    await page.waitForTimeout(300);
    const dialog = await page.evaluate(() => ({
      image: document.querySelector("[data-app-qr-image]")?.getAttribute("src"),
      address: document.querySelector("[data-app-qr-address]")?.textContent,
      addressHref: document.querySelector("[data-app-qr-address]")?.getAttribute("href"),
      note: document.querySelector("[data-app-qr-iphone]")?.textContent ?? null,
      autoupdate: Boolean(document.querySelector("[data-app-qr-autoupdate]")),
      lead: document.querySelector("[data-app-qr-dialog] p")?.textContent ?? null,
      checked: document.querySelector('[data-app-qr-target][aria-checked="true"]')?.getAttribute("data-app-qr-target"),
    }));
    await page.locator("[data-app-qr-dialog]").screenshot({ path: path.join(OUT, "landing-qr-iphone.png") });
    await page.click('[data-app-qr-target="apk"]');
    await page.waitForTimeout(300);
    const apkStillHasNote = await page.evaluate(() => Boolean(document.querySelector("[data-app-qr-autoupdate]")) && !document.querySelector("[data-app-qr-iphone]"));
    await page.keyboard.press("Escape");
    await page.locator("[data-app-links]").screenshot({ path: path.join(OUT, "landing-footer-apps.png") });
    results["landing"] = { footerLink, tabs, dialog, apkStillHasNote, errors };
    await ctx.close();
  }

  await browser.close();

  // Expectations.
  const expect = (cond, msg) => {
    if (!cond) problems.push(msg);
  };
  const r = results;
  const noErrors = (name) => expect(r[name].errors.length === 0, `${name}: errors ${JSON.stringify(r[name].errors)}`);
  expect(r["iphone-safari18"].device === "ios-safari" && !r["iphone-safari18"].ios26, "safari18 device");
  expect(r["iphone-safari18"].guide && r["iphone-safari18"].steps === 4, "safari18 guide + 4 steps");
  expect(!r["iphone-safari18"].otherBrowser && !r["iphone-safari18"].android && !r["iphone-safari18"].desktop && !r["iphone-safari18"].opening, "safari18: no other blocks");
  expect(r["iphone-safari18"].step1Classic && !r["iphone-safari18"].step1Ios26, "safari18: classic step 1");
  expect(r["iphone-safari26"].ios26 && r["iphone-safari26"].step1Ios26 && !r["iphone-safari26"].step1Classic, "safari26: iOS 26 step 1");
  expect(r["ipad-desktop-ua"].device === "ios-safari", "iPad desktop UA = ios-safari");
  expect(r["iphone-chrome"].device === "ios-other" && r["iphone-chrome"].otherBrowser, "chrome iOS banner");
  expect(/скопирована|copied/i.test(r["iphone-chrome"].copyLabel), `copy label: ${r["iphone-chrome"].copyLabel}`);
  expect(/\/iphone$/.test(r["iphone-chrome"].clipboard), `clipboard: ${r["iphone-chrome"].clipboard}`);
  expect(r["iphone-telegram"].device === "ios-other" && r["iphone-telegram"].otherBrowser, "telegram banner");
  expect(r["android"].device === "android" && r["android"].android, "android card");
  expect(JSON.stringify(r["android"].androidLinks) === JSON.stringify(["https://www.rustore.ru/catalog/app/ru.wesetup.app", "/download/android"]), `android links ${r["android"].androidLinks}`);
  expect(r["desktop"].device === "desktop" && r["desktop"].desktop, "desktop card");
  expect(r["desktop"].qr.src === "/api/app-qr/iphone?locale=ru" && r["desktop"].qr.naturalWidth > 0, `desktop qr ${JSON.stringify(r["desktop"].qr)}`);
  expect(r["iphone-dark"].theme === "dark", "dark theme");
  expect(r["iphone-safari18"].theme === "light", "light theme");
  expect(r["iphone-320"].scrollWidth <= r["iphone-320"].clientWidth, `320px overflow ${r["iphone-320"].scrollWidth}`);
  for (const name of ["iphone-safari18", "iphone-dark"]) {
    const s = r[name];
    expect(s.cardBorders.length >= 5 && s.cardBorders.every((c) => c === "rgba(0, 0, 0, 0)"), `${name}: card borders ${s.cardBorders}`);
    expect(s.buttonShadows.length >= 3 && s.buttonShadows.every((c) => c === "none"), `${name}: button shadows ${s.buttonShadows}`);
    expect(s.secondaryBorder === "rgba(0, 0, 0, 0)", `${name}: secondary border ${s.secondaryBorder}`);
    expect(s.canvas !== s.cardFill, `${name}: card fill ${s.cardFill} = canvas ${s.canvas}`);
  }
  expect(r["iphone-safari18"].canvas === "rgb(243, 244, 249)", `light canvas ${r["iphone-safari18"].canvas}`);
  expect(r["iphone-en"].device === "ios-safari" && r["iphone-en"].steps === 4, "en page");
  expect(r["iphone-uz"].device === "ios-safari" && r["iphone-uz"].steps === 4, "uz page");
  expect(r["standalone-ios"].navigations.includes("/mini?src=pwa"), `standalone iOS → ${JSON.stringify(r["standalone-ios"].navigations)}`);
  expect(r["standalone-display-mode"].navigations.includes("/mini?src=pwa"), `display-mode → ${JSON.stringify(r["standalone-display-mode"].navigations)}`);
  expect(r["wesetup-app"].navigations.some((n) => n.startsWith("/mini") && !n.includes("src=pwa")), `app → ${JSON.stringify(r["wesetup-app"].navigations)}`);
  for (const name of ["iphone-safari18", "iphone-safari26", "iphone-chrome", "android", "desktop", "iphone-dark", "iphone-en", "iphone-uz"]) noErrors(name);
  const l = r["landing"];
  expect(l.footerLink.href === "/iphone" && l.footerLink.text === "iPhone" && l.footerLink.label, `footer link ${JSON.stringify(l.footerLink)}`);
  expect(JSON.stringify(l.tabs) === JSON.stringify(["RuStore", "Файл APK", "iPhone"]), `tabs ${l.tabs}`);
  expect(l.dialog.checked === "iphone" && l.dialog.image === "/api/app-qr/iphone?locale=ru", `dialog image ${l.dialog.image}`);
  expect(/\/iphone$/.test(l.dialog.address) && l.dialog.addressHref === "/iphone", `dialog address ${l.dialog.address}`);
  expect(l.dialog.note && !l.dialog.autoupdate, "iPhone note, no APK note");
  expect(l.apkStillHasNote, "APK tab keeps its note");
  expect(l.errors.length === 0, `landing errors ${JSON.stringify(l.errors)}`);

  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ base: BASE, results, problems, curl: VIA_CURL ? curlStats : undefined }, null, 2));
  console.log(JSON.stringify({ problems, summary: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.device ?? v.url])) }, null, 2));
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
