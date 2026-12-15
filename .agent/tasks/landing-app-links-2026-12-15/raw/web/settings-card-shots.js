// Notification settings card with the app links (cabinet), light and dark theme.
// Usage: node settings-card-shots.js <outDir>
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const outDir = process.argv[2];
const BASE = "http://localhost:3000";
const pass = fs.readFileSync("<scratchpad>/demo-pass.txt", "utf8").trim();

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await context.addInitScript((t) => {
      try {
        localStorage.setItem("wesetup-theme-mode", t);
        localStorage.setItem("wesetup-app-theme", t);
        localStorage.setItem("wesetup-theme-auto-schedule", "0");
      } catch {}
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(240000);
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
    await page.screenshot({ path: path.join(outDir, `settings-page-${theme}-raw.png`) });
    // Close whatever dialog covers the page (onboarding, news) before the card shot.
    const dialogs = await page.$$eval('[role="dialog"], [data-state="open"][role="alertdialog"]', (els) => els.map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 80)));
    console.error("dialogs:", JSON.stringify(dialogs));
    // Local demo user only: accept the updated offer so the dialog goes away.
    const terms = page.locator('[role="dialog"]').filter({ hasText: "Мы обновили условия" });
    if (await terms.count()) {
      await terms.locator('input[type="checkbox"], button[role="checkbox"]').first().click();
      await terms.getByRole("button", { name: /Принять и продолжить/ }).click();
      await terms.waitFor({ state: "detached", timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
    const card = block.locator("xpath=..");
    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(1000);
    const shot = path.join(outDir, `settings-card-${theme}.png`);
    await card.screenshot({ path: shot, animations: "disabled" });
    const info = await block.evaluate((el) => ({
      links: [...el.querySelectorAll("a")].map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute("href"),
        target: a.getAttribute("target"),
        bg: getComputedStyle(a).backgroundColor,
        border: getComputedStyle(a).borderTopWidth + " " + getComputedStyle(a).borderTopStyle,
      })),
    }));
    results.push({ theme, shot: path.basename(shot), ...info });
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, "settings-card-results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
})().catch((e) => {
  console.error(String(e).slice(0, 500));
  process.exit(1);
});
