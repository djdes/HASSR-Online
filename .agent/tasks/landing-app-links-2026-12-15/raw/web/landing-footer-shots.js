// Snapshots of the public footer's left column (landing page) and the app links in it.
// Usage: node landing-footer-shots.js <outDir> <label> [baseUrl]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const outDir = process.argv[2];
const label = process.argv[3] || "shot";
const base = process.argv[4] || "http://localhost:3000";
fs.mkdirSync(outDir, { recursive: true });

const VIEWS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone", width: 412, height: 915 },
];
const THEMES = ["light", "dark"];

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const view of VIEWS) {
    for (const theme of THEMES) {
      const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: 1 });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem("wesetup-theme-mode", t);
          localStorage.setItem("wesetup-app-theme", t);
          localStorage.setItem("wesetup-theme-auto-schedule", "0");
        } catch {}
      }, theme);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      for (const locale of view.name === "desktop" && theme === "light" ? ["ru", "en", "uz"] : ["ru"]) {
        const url = locale === "ru" ? `${base}/` : `${base}/${locale}`;
        await page.goto(url, { waitUntil: "load", timeout: 180000 });
        const footer = page.locator("footer.public-footer");
        await footer.waitFor({ timeout: 60000 });
        // Lazy sections above the footer change the page height while scrolling:
        // scroll to the end until the height stops changing.
        let last = -1;
        for (let i = 0; i < 12; i++) {
          const h = await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); return document.body.scrollHeight; });
          if (h === last) break;
          last = h;
          await page.waitForTimeout(700);
        }
        const ok = page.getByRole("button", { name: /^(OK|ОК)$/ });
        if (await ok.count()) await ok.first().click().catch(() => {});
        await footer.scrollIntoViewIfNeeded();
        await page.waitForTimeout(1200);
        // Left column = first child of the footer grid.
        const left = footer.locator(":scope > div.mx-auto").first().locator(":scope > div").first();
        const shot = path.join(outDir, `${label}-${view.name}-${theme}-${locale}.png`);
        await left.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(400);
        await left.screenshot({ path: shot, animations: "disabled" });
        const info = await left.evaluate((el) => {
          const links = [...el.querySelectorAll("a")].map((a) => ({
            text: a.textContent.trim(),
            href: a.getAttribute("href"),
            target: a.getAttribute("target"),
            rel: a.getAttribute("rel"),
          }));
          const box = el.getBoundingClientRect();
          const overflow = [...el.querySelectorAll("*")].some((n) => {
            const r = n.getBoundingClientRect();
            return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1);
          });
          return { links, width: Math.round(box.width), overflow, text: el.innerText.replace(/\s+/g, " ").slice(-400) };
        });
        results.push({ view: view.name, theme, locale, shot: path.basename(shot), ...info, errors: [...errors] });
      }
      await context.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, `${label}-results.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.map((r) => ({ view: r.view, theme: r.theme, locale: r.locale, links: r.links.length, overflow: r.overflow, errors: r.errors.length })), null, 0));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
