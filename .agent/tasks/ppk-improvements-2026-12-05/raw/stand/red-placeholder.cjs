// One-off RED check on the running stand: how the phone search field cuts its long placeholder.
const { readFileSync } = require("node:fs");
const { chromium, devices } = require("playwright");
const BASE = "http://localhost:3005";
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...devices["iPhone 13"], locale: "ru-RU" });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 120_000 });
  await page.waitForFunction(() => {
    const button = document.querySelector('button[type="submit"]');
    return button && Object.keys(button).some((key) => key.startsWith("__react"));
  }, null, { timeout: 60_000 });
  await page.fill("#email", data.manager);
  await page.fill("#password", data.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  await page.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 120_000 });
  // Streaming: for ~100 ms the segment also sits in a hidden <div id="S:…"> until React swaps it in.
  await page.waitForFunction(() => document.querySelectorAll("[data-ppk-search]").length === 1 && !document.querySelector("[data-ppk-search]").closest("[hidden]"), null, { timeout: 60_000 });
  const input = page.locator('[data-ppk-search] input[type="search"]');
  const hint = await input.evaluate((node) => {
    const style = getComputedStyle(node);
    const context = document.createElement("canvas").getContext("2d");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const box = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const text = Math.round(context.measureText(node.placeholder).width);
    return { longer: text > box, text, box: Math.round(box), textOverflow: style.textOverflow };
  });
  console.log(JSON.stringify(hint));
  console.log(hint.longer && hint.textOverflow === "ellipsis" ? "PASS" : "FAIL (expected before the fix)");
  await browser.close();
})().catch((error) => { console.error(error.message); process.exit(2); });
