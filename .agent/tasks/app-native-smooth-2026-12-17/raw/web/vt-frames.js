// Frames from the middle of a page-to-page transition, slowed down to 3 s by an injected style.
const { chromium } = require("playwright");
const fs = require("fs");
const OUT = "/tmp/claude-0/s/680583998125/scratchpad/smooth";
const UA = "Mozilla/5.0 (Linux; Android 11; T10 Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)";
const HUB = fs.readFileSync(OUT + "/hub-path.txt", "utf8").trim();
const SLOW = `(() => {
  window.__wesetupDevice = Object.freeze({ ram: 7.5, cores: 8, lowRam: false, lite: false });
  window.__revealAt = null;
  window.__vtState = "none";
  addEventListener("pagereveal", (e) => {
    if (!e.viewTransition) return;
    const slow = document.createElement("style");
    slow.textContent = "::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation-duration:3s!important}";
    (document.head || document.documentElement).appendChild(slow);
    window.__revealAt = performance.now();
    window.__vtState = "started";
    e.viewTransition.ready.then(() => (window.__vtState = "ready@" + Math.round(performance.now() - window.__revealAt)), (err) => (window.__vtState = "skipped:" + err.name + ":" + err.message));
    e.viewTransition.finished.then(() => (window.__vtFinished = Math.round(performance.now() - window.__revealAt)));
  });
})();`;
async function frames(page, label, go) {
  await go();
  await page.waitForFunction(() => window.__revealAt !== null, null, { timeout: 120000 });
  const shots = [];
  for (const at of [400, 1500, 2600]) {
    const now = await page.evaluate(() => performance.now() - window.__revealAt);
    if (at > now) await page.waitForTimeout(at - now);
    const t = await page.evaluate(() => Math.round(performance.now() - window.__revealAt));
    const anims = await page.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.pseudoElement).map((a) => `${a.effect.pseudoElement} ${Math.round(a.currentTime)}/${a.effect.getTiming().duration} ${a.playState}`));
    console.log(label, at, await page.evaluate(() => [window.__vtState, window.__vtFinished, [...document.querySelectorAll("style")].some((x) => x.textContent.includes("3s!important")), document.querySelector("style") && document.querySelector("style").parentNode.nodeName]), JSON.stringify(anims));
    const file = `${OUT}/vt-${label}-${String(at).padStart(4, "0")}.png`;
    await page.screenshot({ path: file });
    shots.push({ file, t });
  }
  await page.waitForTimeout(1500);
  return shots;
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ storageState: OUT + "/tablet-state.json", userAgent: UA, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: SLOW });
  const page = await ctx.newPage();
  page.setDefaultTimeout(240000);
  await page.goto("http://localhost:3000/mini/kiosk", { waitUntil: "load" });
  await page.waitForSelector('[data-testid="kiosk-status"][data-detail="updated"]', { timeout: 180000 });
  await page.waitForTimeout(800);
  const out = {};
  out.toQr = await frames(page, "to-qr", () => page.evaluate((href) => location.assign(href), HUB));
  out.home = await frames(page, "home", () => page.click('[data-testid="kiosk-dock-home"]'));
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})();
