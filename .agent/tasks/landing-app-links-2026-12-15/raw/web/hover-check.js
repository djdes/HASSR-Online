const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const out = [];
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((t) => { try { localStorage.setItem("wesetup-theme-mode", t); localStorage.setItem("wesetup-app-theme", t); localStorage.setItem("wesetup-theme-auto-schedule", "0"); } catch {} }, theme);
    const page = await context.newPage();
    await page.goto("http://localhost:3000/about", { waitUntil: "load", timeout: 180000 });
    const block = page.locator("footer.public-footer [data-app-links]");
    await block.waitFor({ timeout: 60000 });
    await block.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(800);
    for (const name of ["RuStore", /APK/]) {
      const link = block.getByRole("link", { name });
      const before = await link.evaluate((a) => ({ bg: getComputedStyle(a).backgroundColor, color: getComputedStyle(a).color }));
      await link.hover();
      await page.waitForTimeout(400);
      const after = await link.evaluate((a) => ({ bg: getComputedStyle(a).backgroundColor, color: getComputedStyle(a).color, border: getComputedStyle(a).borderTopColor }));
      out.push({ theme, link: String(name), before, hover: after });
      await block.screenshot({ path: `<scratchpad>/landing-shots/hover-${theme}-${String(name).replace(/\W/g, "")}.png` });
      await page.mouse.move(5, 5);
    }
    await context.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})().catch((e) => { console.error(String(e).slice(0, 400)); process.exit(1); });
