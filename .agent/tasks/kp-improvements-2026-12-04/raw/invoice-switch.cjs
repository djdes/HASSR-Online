// Invoice switch: on → the KP objects, off → today's points (no subscription → 1), on again → the KP objects.
const { chromium } = require("playwright");
const [ORG, OUT] = process.argv.slice(2);
const BASE = "http://localhost:3000";
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2, locale: "ru-RU" });
  const page = await context.newPage();
  page.setDefaultTimeout(180000);
  await page.goto(`${BASE}/login`);
  await page.fill("#email", "root@kpcheck.local");
  await page.fill("#password", "kpcheck-root-1");
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 240000 });
  await page.goto(`${BASE}/root/organizations/${ORG}`);
  await page.click("[data-testid=invoice-open]");
  await page.waitForSelector("[data-testid=invoice-dialog]");
  await page.waitForTimeout(500);
  const ok = page.getByRole("button", { name: /^(ОК|OK)$/ });
  if (await ok.count()) await ok.first().click().catch(() => undefined);
  const points = page.locator("[data-testid=invoice-dialog] input[type=number]");
  const state = async (label) =>
    console.log(`${label}: switch=${await page.isChecked("[data-testid=invoice-individual]")} points=${await points.inputValue()} | ${(await page.locator("[data-testid=invoice-estimate]").innerText()).replace(/\s+/g, " ")}`);
  await state("opened");
  await page.uncheck("[data-testid=invoice-individual]");
  await state("switched off");
  await page.locator("[role=dialog]").first().screenshot({ path: `${OUT}/invoice-list-price-light.png` });
  await page.check("[data-testid=invoice-individual]");
  await state("switched on again");
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
