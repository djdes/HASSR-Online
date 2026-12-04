/**
 * Проверка окна «КП для …» на локальном dev-сервере (доказательства задачи):
 * снимки в светлой и тёмной теме, ошибка строки цен блокирует PDF, PDF скачивается.
 *   KP_EMAIL=<root> KP_PASSWORD=<пароль> node dialog-check.cjs <orgId> <папка>
 * Локальная база с тестовой организацией, сервер — `next dev -p 3000` с минимальным env
 * (без .env.shared).
 */
const { chromium } = require("playwright");
const ORG = process.argv[2];
const OUT = process.argv[3];
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 2300 }, deviceScaleFactor: 1, locale: "ru-RU" });
  const page = await context.newPage();
  page.setDefaultTimeout(240000);
  await page.goto("http://localhost:3000/login");
  await page.fill("#email", process.env.KP_EMAIL ?? "");
  await page.fill("#password", process.env.KP_PASSWORD ?? "");
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 240000 });
  console.log("logged in:", page.url());

  async function openDialog(theme) {
    await page.goto(`http://localhost:3000/root/organizations/${ORG}`);
    await page.waitForSelector("[data-testid=proposal-open]");
    await page.evaluate((value) => {
      const shells = document.querySelectorAll(".app-shell");
      if (shells.length) shells.forEach((el) => el.setAttribute("data-app-theme", value));
      else document.body.setAttribute("data-app-theme", value);
    }, theme);
    await page.click("[data-testid=proposal-open]");
    await page.waitForSelector("[data-testid=proposal-dialog]");
    await page.getByRole("button", { name: "Премиум", exact: true }).click();
    await page.check("[data-testid=proposal-individual-toggle]");
    await page.waitForSelector("[data-testid=proposal-individual]");
    // Переключатель тарифа анимирует плашку — снимаем после анимации.
    await page.waitForTimeout(800);
  }
  const dialog = () => page.locator("[role=dialog]").first();

  await openDialog("light");
  await dialog().screenshot({ path: `${OUT}/dialog-light.png` });
  // Ошибка строки: у второй строки стёрто «объектов от».
  await page.fill("[data-testid=proposal-tier-from-1]", "");
  await page.locator("[data-testid=proposal-individual]").screenshot({ path: `${OUT}/dialog-light-error.png` });
  const pdfDisabled = await page.locator("[data-testid=proposal-pdf]").isDisabled();
  console.log("pdf button disabled on error:", pdfDisabled);
  await page.fill("[data-testid=proposal-tier-from-1]", "50");
  console.log("pdf button disabled after fix:", await page.locator("[data-testid=proposal-pdf]").isDisabled());
  // Скачать PDF из окна — тот же путь, что у ROOT.
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=proposal-pdf]")]);
  await download.saveAs(`${OUT}/dialog-download.pdf`);
  console.log("downloaded:", download.suggestedFilename());

  await openDialog("dark");
  await dialog().screenshot({ path: `${OUT}/dialog-dark.png` });
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
