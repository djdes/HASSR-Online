// Cabinet: notification settings card → «QR-код для скачивания» → dialog (light/dark) + decode.
// Usage: node app-qr-settings.js <outDir>
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const DEC = "/tmp/claude-0/s/680583998125/scratchpad/qr-decode/node_modules/";
const jsQR = require(DEC + "jsqr");
const { PNG } = require(DEC + "pngjs");

const outDir = process.argv[2];
const BASE = "http://localhost:3000";
const pass = fs.readFileSync("/tmp/claude-0/s/680583998125/scratchpad/demo-pass.txt", "utf8").trim();

function decode(file) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const hit = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: "attemptBoth" });
  return hit ? hit.data : null;
}

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    await context.addInitScript((t) => {
      try {
        localStorage.setItem("wesetup-theme-mode", t);
        localStorage.setItem("wesetup-app-theme", t);
        localStorage.setItem("wesetup-theme-auto-schedule", "0");
      } catch {}
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(240000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE + "/login", { waitUntil: "load" });
    await page.waitForTimeout(2000);
    await page.fill("#email", "demo-screenshots@wesetup.local");
    await page.fill("#password", pass);
    await page.click("form:has(#password) button[type=submit]");
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 240000 });
    await page.goto(BASE + "/settings/notifications", { waitUntil: "load" });
    const block = page.locator("[data-app-links]");
    await block.waitFor({ timeout: 120000 });
    await page.waitForTimeout(1500);
    const terms = page.locator('[role="dialog"]').filter({ hasText: "Мы обновили условия" });
    if (await terms.count()) {
      await terms.locator('input[type="checkbox"], button[role="checkbox"]').first().click();
      await terms.getByRole("button", { name: /Принять и продолжить/ }).click();
      await terms.waitFor({ state: "detached", timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
    const card = block.locator("xpath=..");
    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(800);
    await card.screenshot({ path: path.join(outDir, `settings-card-${theme}.png`), animations: "disabled" });
    await block.locator("[data-app-qr-open]").click();
    const dialog = page.locator("[data-app-qr-dialog]");
    await dialog.waitFor({ timeout: 30000 });
    await page.waitForFunction(() => {
      const el = document.querySelector("[data-app-qr-dialog] img[data-app-qr-image]");
      return el && el.complete && el.naturalWidth > 0;
    }, null, { timeout: 60000 });
    await page.waitForTimeout(900);
    const shot = path.join(outDir, `settings-dialog-${theme}.png`);
    await dialog.screenshot({ path: shot, animations: "disabled" });
    const qr = path.join(outDir, `settings-qr-${theme}.png`);
    await dialog.locator("img[data-app-qr-image]").screenshot({ path: qr, animations: "disabled" });
    const style = await dialog.evaluate((el) => {
      const track = el.querySelector('[role="radiogroup"]');
      const cs = getComputedStyle(track);
      return { trackBorder: cs.borderTopColor, trackBg: cs.backgroundColor, dialogBg: getComputedStyle(el).backgroundColor };
    });
    results.push({ theme, decoded: decode(qr), style, errors });
    await page.keyboard.press("Escape");
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, "settings-results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 1));
})().catch((e) => {
  console.error(String(e).slice(0, 800));
  process.exit(1);
});
