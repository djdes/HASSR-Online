// Visual pass (no sends): the whole KP window on desktop (light/dark) and phone, the history, the fixed letter at 375 px.
const { chromium, devices } = require("playwright");
const fs = require("fs");
const [ORG, OUT] = process.argv.slice(2);

const HIDE_DEV = () => {
  const style = document.createElement("style");
  style.textContent = "nextjs-portal{display:none!important}";
  document.documentElement.appendChild(style);
};
const BASE = "http://localhost:3000";

async function login(context) {
  await context.addInitScript(HIDE_DEV);
  const page = await context.newPage();
  page.setDefaultTimeout(240000);
  await page.goto(`${BASE}/login`);
  await page.fill("#email", process.env.KP_CHECK_EMAIL);
  await page.fill("#password", process.env.KP_CHECK_PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 240000 });
  return page;
}
const theme = (page, value) => page.evaluate((v) => document.querySelectorAll("[data-app-theme]").forEach((el) => el.setAttribute("data-app-theme", v)), value);
async function openDialog(page) {
  await page.goto(`${BASE}/root/organizations/${ORG}`);
  await page.waitForSelector("[data-testid=proposal-open]");
  await page.click("[data-testid=proposal-open]");
  await page.waitForSelector("[data-testid=proposal-dialog]");
  await page.waitForTimeout(400);
}
const chip = (page, name, channel) => page.locator("[data-testid=proposal-messengers] button").filter({ hasText: name }).filter({ hasText: channel });
async function setChip(page, name, channel, on) {
  const button = chip(page, name, channel);
  if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
}
async function setEmail(page, email, on) {
  const button = page.locator("[data-testid=proposal-dialog] button[aria-pressed]").filter({ hasText: email }).first();
  if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
}
async function bold(page, phrase) {
  await page.locator("[data-testid=proposal-message]").evaluate((el, value) => {
    const start = el.value.indexOf(value);
    el.focus();
    el.setSelectionRange(start, start + value.length);
  }, phrase);
  await page.click("[data-testid=proposal-bold]");
  await page.waitForTimeout(200);
}
async function resetText(page) {
  const reset = page.getByRole("button", { name: "Вернуть текст по умолчанию" });
  if (await reset.count()) await reset.click();
}
// Unfold the window: no inner scroll, the message box at full height, then shoot the panel.
async function shootWholeDialog(page, file, width) {
  const height = await page.evaluate(() => {
    const dialog = document.querySelector("[role=dialog]");
    const scroller = dialog.querySelector(".overflow-y-auto");
    const textarea = dialog.querySelector("[data-testid=proposal-message]");
    if (textarea) textarea.style.height = textarea.scrollHeight + 4 + "px";
    let panel = scroller;
    while (panel.parentElement && panel.parentElement !== dialog) panel = panel.parentElement;
    for (let el = scroller; el && el !== dialog; el = el.parentElement) {
      el.style.maxHeight = "none";
      el.style.height = "auto";
      el.style.overflow = "visible";
    }
    scroller.style.flex = "none";
    dialog.style.alignItems = "flex-start";
    dialog.style.padding = "24px 16px";
    panel.setAttribute("data-shot-panel", "1");
    return Math.ceil(panel.getBoundingClientRect().height) + 48;
  });
  await page.setViewportSize({ width, height: Math.max(height, 700) });
  await page.waitForTimeout(300);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.locator("[data-shot-panel]").screenshot({ path: file });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  // Desktop, light and dark: «Коротко», email + Telegram to two people, PDF attached, a bold phrase.
  for (const mode of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "ru-RU", timezoneId: "Europe/Moscow" });
    const page = await login(ctx);
    await openDialog(page);
    await theme(page, mode);
    await page.selectOption("[data-testid=proposal-layout]", "short");
    await resetText(page);
    await setEmail(page, "owner@bfs.example", true);
    await setChip(page, "Куликова", "Telegram", true);
    await setChip(page, "Петров", "Telegram", true);
    await bold(page, "коммерческое предложение WeSetup");
    await shootWholeDialog(page, `${OUT}/A-dialog-desktop-${mode}.png`, 1280);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${BASE}/root/organizations/${ORG}`);
    await page.waitForSelector("[data-testid=proposal-history]");
    await theme(page, mode);
    await page.waitForTimeout(300);
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.locator("[data-testid=client-documents]").screenshot({ path: `${OUT}/B-documents-history-${mode}.png` });
    await ctx.close();
  }

  // Phone: Telegram to the owner only, no PDF, a bold phrase.
  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "ru-RU", timezoneId: "Europe/Moscow" });
  const pp = await login(phone);
  await openDialog(pp);
  await setEmail(pp, "owner@bfs.example", false);
  await setChip(pp, "Петров", "Telegram", false);
  await setChip(pp, "Куликова", "Telegram", true);
  if (await pp.locator("[data-testid=proposal-attach]").isChecked()) await pp.uncheck("[data-testid=proposal-attach]");
  await resetText(pp);
  await bold(pp, "ООО «БФС»");
  await shootWholeDialog(pp, `${OUT}/C-dialog-phone.png`, 390);
  await pp.setViewportSize({ width: 390, height: 844 });
  await pp.goto(`${BASE}/root/organizations/${ORG}`);
  await pp.waitForSelector("[data-testid=proposal-history]");
  await pp.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await pp.locator("[data-testid=proposal-history]").screenshot({ path: `${OUT}/D-history-phone.png` });
  await phone.close();

  // The letter with the current code at 375 px.
  const mail = await browser.newContext({ viewport: { width: 375, height: 800 }, deviceScaleFactor: 2 });
  await mail.addInitScript(HIDE_DEV);
  const mp = await mail.newPage();
  await mp.setContent(fs.readFileSync(`${OUT}/mail-fixed.html`, "utf8"), { waitUntil: "load" });
  console.log("mail overflow:", await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
  await mp.screenshot({ path: `${OUT}/E-mail-375.png`, fullPage: true });
  await browser.close();
  console.log("DONE");
})().catch((error) => {
  console.error("SHOTS FAILED", error);
  process.exit(1);
});
