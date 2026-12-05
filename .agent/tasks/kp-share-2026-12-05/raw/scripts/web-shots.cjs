// Public KP pages as the client sees them (no sign-in), cookie banner accepted first.
const { chromium, devices } = require("playwright");
const [OUT, SHORT, LETTER, REVOKED] = process.argv.slice(2);

const HIDE_DEV = () => {
  const style = document.createElement("style");
  style.textContent = "nextjs-portal{display:none!important}";
  document.documentElement.appendChild(style);
};
async function shoot(browser, options, url, file, full = true) {
  const ctx = await browser.newContext({ locale: "ru-RU", timezoneId: "Europe/Moscow", ...options });
  await ctx.addInitScript(HIDE_DEV);
  const page = await ctx.newPage();
  page.setDefaultTimeout(240000);
  await page.goto(url);
  await page.waitForSelector("h1");
  const ok = page.getByRole("button", { name: "ОК", exact: true });
  await ok.waitFor({ timeout: 8000 }).then(() => ok.click()).catch(() => undefined);
  await page.waitForTimeout(800);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.screenshot({ path: file, fullPage: full });
  const strong = await page.locator("strong").count();
  await ctx.close();
  return strong;
}
(async () => {
  const browser = await chromium.launch();
  const desktop = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 };
  const phone = { ...devices["iPhone 13"] };
  console.log("short desktop strong:", await shoot(browser, desktop, SHORT, `${OUT}/G-web-short-desktop.png`));
  console.log("short phone strong:", await shoot(browser, phone, SHORT, `${OUT}/H-web-short-phone.png`));
  console.log("letter phone strong:", await shoot(browser, phone, LETTER, `${OUT}/J-web-letter-phone.png`));
  console.log("revoked phone strong:", await shoot(browser, phone, REVOKED, `${OUT}/I-web-revoked-phone.png`, false));
  await browser.close();
})();
