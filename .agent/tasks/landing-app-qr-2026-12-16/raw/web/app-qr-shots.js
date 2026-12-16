// Footer «QR-код для скачивания» → branded dialog: screenshots + real QR decode.
// Usage: node app-qr-shots.js <outDir> [baseUrl]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const DEC = "/tmp/claude-0/s/680583998125/scratchpad/qr-decode/node_modules/";
const jsQR = require(DEC + "jsqr");
const { PNG } = require(DEC + "pngjs");

const outDir = process.argv[2];
const base = process.argv[3] || "http://localhost:3000";
fs.mkdirSync(outDir, { recursive: true });

const RUSTORE = "https://www.rustore.ru/catalog/app/ru.wesetup.app";

function decode(file) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const hit = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: "attemptBoth" });
  return hit ? hit.data : null;
}

async function settle(page) {
  let last = -1;
  for (let i = 0; i < 12; i++) {
    const h = await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
      return document.body.scrollHeight;
    });
    if (h === last) break;
    last = h;
    await page.waitForTimeout(700);
  }
  const ok = page.getByRole("button", { name: /^(OK|ОК)$/ });
  if (await ok.count()) await ok.first().click().catch(() => {});
}

async function waitQrImage(page, target) {
  const img = page.locator("[data-app-qr-dialog] img[data-app-qr-image]");
  await page.waitForFunction(
    (t) => {
      const el = document.querySelector("[data-app-qr-dialog] img[data-app-qr-image]");
      return el && el.getAttribute("src").includes(`/api/app-qr/${t}?`) && el.complete && el.naturalWidth > 0;
    },
    target,
    { timeout: 60000 },
  );
  await page.waitForTimeout(500);
  return img;
}

const RUNS = [
  { view: "desktop", width: 1280, height: 900, theme: "light", locales: ["ru", "en", "uz"] },
  { view: "desktop", width: 1280, height: 900, theme: "dark", locales: ["ru"] },
  { view: "phone", width: 412, height: 915, theme: "light", locales: ["ru"] },
  { view: "phone", width: 412, height: 915, theme: "dark", locales: ["ru"] },
];

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const run of RUNS) {
    for (const locale of run.locales) {
      const context = await browser.newContext({ viewport: { width: run.width, height: run.height }, deviceScaleFactor: 2 });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem("wesetup-theme-mode", t);
          localStorage.setItem("wesetup-app-theme", t);
          localStorage.setItem("wesetup-theme-auto-schedule", "0");
        } catch {}
      }, run.theme);
      const page = await context.newPage();
      const errors = [];
      const qrRequests = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("response", (r) => {
        if (r.url().includes("/api/app-qr/")) qrRequests.push({ url: r.url().replace(base, ""), status: r.status(), type: r.headers()["content-type"] });
      });
      const tag = `${run.view}-${run.theme}-${locale}`;
      const url = locale === "ru" ? `${base}/` : `${base}/${locale}`;
      const html = await (await page.goto(url, { waitUntil: "load", timeout: 240000 })).text();
      const footer = page.locator("footer.public-footer");
      await footer.waitFor({ timeout: 60000 });
      await settle(page);
      const block = footer.locator("[data-app-links]");
      await block.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(600);
      const left = footer.locator(":scope > div.mx-auto").first().locator(":scope > div").first();
      await left.screenshot({ path: path.join(outDir, `footer-${tag}.png`), animations: "disabled" });
      const footerInfo = await block.evaluate((el) => {
        const btn = el.querySelector("[data-app-qr-open]");
        const col = el.parentElement.getBoundingClientRect();
        const r = btn.getBoundingClientRect();
        return {
          anchor: btn.textContent.trim(),
          tag: btn.tagName,
          color: getComputedStyle(btn).color,
          insideColumn: r.left >= col.left - 1 && r.right <= col.right + 1,
        };
      });
      const requestsBeforeOpen = qrRequests.length;
      const pageHtmlHasQr = /\/api\/app-qr\/|data-app-qr-dialog/.test(html);

      // Open the dialog.
      await block.locator("[data-app-qr-open]").click();
      const dialog = page.locator("[data-app-qr-dialog]");
      await dialog.waitFor({ timeout: 30000 });
      const imgR = await waitQrImage(page, "rustore");
      await page.waitForTimeout(700); // open animation
      const focusOnOpen = await page.evaluate(() => {
        const el = document.activeElement;
        return el ? `${el.getAttribute("role")}:${el.textContent.trim()}:${el.getAttribute("aria-checked")}` : null;
      });
      const dialogShot = path.join(outDir, `dialog-${tag}-rustore.png`);
      if (run.view === "phone") await page.screenshot({ path: dialogShot, animations: "disabled" });
      else await dialog.screenshot({ path: dialogShot, animations: "disabled" });
      const qrShotR = path.join(outDir, `qr-${tag}-rustore.png`);
      await imgR.screenshot({ path: qrShotR, animations: "disabled" });
      const rustore = {
        decoded: decode(qrShotR),
        decodedFromDialogShot: decode(dialogShot),
        info: await dialog.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return {
            title: el.querySelector("h2")?.textContent.trim(),
            lead: el.querySelector("p")?.textContent.trim(),
            checked: [...el.querySelectorAll('[role="radio"]')].map((b) => `${b.textContent.trim()}=${b.getAttribute("aria-checked")}`),
            address: el.querySelector("[data-app-qr-address]")?.textContent.trim(),
            addressHref: el.querySelector("[data-app-qr-address]")?.getAttribute("href"),
            addressTarget: el.querySelector("[data-app-qr-address]")?.getAttribute("target"),
            alt: el.querySelector("img[data-app-qr-image]")?.getAttribute("alt"),
            box: { top: Math.round(box.top), bottom: Math.round(box.bottom), left: Math.round(box.left), right: Math.round(box.right) },
            fits: box.top >= 0 && box.bottom <= window.innerHeight + 1 && box.left >= 0 && box.right <= window.innerWidth + 1,
            scrollable: el.scrollHeight > el.clientHeight + 1,
          };
        }),
      };

      // Switch to APK.
      await dialog.locator('[data-app-qr-target="apk"]').click();
      const imgA = await waitQrImage(page, "apk");
      const dialogShotA = path.join(outDir, `dialog-${tag}-apk.png`);
      if (run.view === "phone") await page.screenshot({ path: dialogShotA, animations: "disabled" });
      else await dialog.screenshot({ path: dialogShotA, animations: "disabled" });
      const qrShotA = path.join(outDir, `qr-${tag}-apk.png`);
      await imgA.screenshot({ path: qrShotA, animations: "disabled" });
      const apk = {
        decoded: decode(qrShotA),
        info: await dialog.evaluate((el) => ({
          lead: el.querySelector("p")?.textContent.trim(),
          checked: [...el.querySelectorAll('[role="radio"]')].map((b) => `${b.textContent.trim()}=${b.getAttribute("aria-checked")}`),
          address: el.querySelector("[data-app-qr-address]")?.textContent.trim(),
          addressHref: el.querySelector("[data-app-qr-address]")?.getAttribute("href"),
          alt: el.querySelector("img[data-app-qr-image]")?.getAttribute("alt"),
        })),
      };

      // Close with Escape; focus returns to the anchor.
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
      const closed = (await page.locator("[data-app-qr-dialog]").count()) === 0;
      const focusBack = await page.evaluate(() => document.activeElement?.hasAttribute("data-app-qr-open") ?? false);

      results.push({
        tag,
        footerInfo,
        pageHtmlHasQr,
        requestsBeforeOpen,
        qrRequests,
        rustore,
        apk,
        rustoreOk: rustore.decoded === RUSTORE,
        apkOk: typeof apk.decoded === "string" && /^https?:\/\/[^/]+\/download\/android$/.test(apk.decoded),
        closed,
        focusBack,
        focusOnOpen,
        errors,
      });
      await context.close();
    }
  }

  // Inside the WeSetup app the whole block (and the anchor) is hidden.
  const app = await browser.newContext({
    viewport: { width: 412, height: 915 },
    userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 WeSetupApp/1.2.0 (android)",
  });
  const appPage = await app.newPage();
  await appPage.goto(`${base}/`, { waitUntil: "load", timeout: 240000 });
  const inApp = {
    appLinks: await appPage.locator("[data-app-links]").count(),
    qrAnchor: await appPage.locator("[data-app-qr-open]").count(),
  };
  await app.close();
  await browser.close();
  fs.writeFileSync(path.join(outDir, "app-qr-results.json"), JSON.stringify({ results, inApp }, null, 2));
  console.log(
    JSON.stringify(
      {
        inApp,
        runs: results.map((r) => ({
          tag: r.tag,
          anchor: r.footerInfo.anchor,
          inside: r.footerInfo.insideColumn,
          htmlQr: r.pageHtmlHasQr,
          before: r.requestsBeforeOpen,
          rustore: r.rustoreOk,
          rustoreFromDialogShot: r.rustore.decodedFromDialogShot === RUSTORE,
          apk: r.apkOk ? r.apk.decoded : `FAIL:${r.apk.decoded}`,
          fits: r.rustore.info.fits,
          closed: r.closed,
          focusBack: r.focusBack,
          focusOnOpen: r.focusOnOpen,
          errors: r.errors.length,
        })),
      },
      null,
      1,
    ),
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
