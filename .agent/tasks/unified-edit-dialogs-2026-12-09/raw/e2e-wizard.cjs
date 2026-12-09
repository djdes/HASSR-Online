// Local check of the unified windows (wizard drafts, object page, areas, staff commission).
const { chromium } = require("playwright");
const OUT = process.argv[2];
const BASE = "http://localhost:3000";

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(60000);
  globalThis.__page = page;
  // Demo user: the «Мы обновили условия» modal can pop up on any page — accept it.
  await page.addLocatorHandler(page.getByText("Мы обновили условия"), async () => {
    const box = page.getByRole("checkbox").filter({ has: page.locator("xpath=.") }).last();
    await page.locator("label:has-text('Я принимаю') input, label:has-text('Я принимаю') [role=checkbox]").first().click({ force: true }).catch(() => box.click());
    await page.getByRole("button", { name: "Принять и продолжить" }).click();
  });
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  const log = (...a) => console.log("[e2e]", ...a);

  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", "demo-screenshots@wesetup.local");
  await page.fill("#password", "DemoScreens2026!");
  await page.locator("form button[type=submit]").first().click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120000 });
  log("logged in", page.url());
  await page.waitForTimeout(4000);

  // --- Wizard
  await page.goto(`${BASE}/settings/buildings/new`);
  await page.waitForSelector("[data-point-wizard]");
  await page.fill("#wizard-name", "Тестовый объект");
  const category = page.locator("[data-wizard-category] button, [data-wizard-category] [role=radio]").first();
  if (await category.count()) await category.click();
  await page.click("[data-wizard-next]");
  await page.waitForSelector('[data-wizard-step="rooms"]');
  const roomButtons = page.locator("[data-wizard-room-settings]");
  log("room settings icons:", await roomButtons.count());
  await shot("01-wizard-rooms");
  await roomButtons.first().click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  log("room dialog name disabled:", await dialog.locator("input").first().isDisabled());
  await shot("02-wizard-room-editor");
  // «Кто убирает»: Петрова Н.А.
  await dialog.getByRole("button", { name: /Выбрать сотрудников/ }).first().click();
  await dialog.getByText("Петрова Н.А.").first().click();
  await dialog.getByRole("button", { name: /Готово/ }).first().click();
  await dialog.getByRole("button", { name: /Сохранить/ }).click();
  await dialog.waitFor({ state: "detached" });
  log("room marked configured:", await page.getByText("настроено").count());
  await page.click("[data-wizard-next]");
  await page.waitForSelector('[data-wizard-step="equipment"]');
  await page.click("[data-wizard-typical-set]");
  await page.click("[data-wizard-next]");
  await page.waitForSelector("[data-wizard-summary]");
  const units = page.locator("[data-wizard-unit-settings]");
  log("unit settings icons:", await units.count());
  await units.first().click();
  const eq = page.getByRole("dialog");
  await eq.waitFor();
  await shot("03-wizard-equipment-dialog");
  await eq.locator("#eq-name").fill("Холодильник для мяса");
  await eq.locator("#eq-serial").fill("SN-42");
  await eq.getByRole("button", { name: /Сохранить/ }).click();
  await eq.waitFor({ state: "detached" });
  log("summary shows renamed unit:", await page.getByText("Холодильник для мяса").count());
  await shot("04-wizard-summary");
  await page.click("[data-wizard-create]");
  await page.waitForURL(/\/settings\/buildings\/(?!new)[^/]+$/, { timeout: 180000 });
  log("created, object page:", page.url());
  await page.waitForLoadState("networkidle").catch(() => {});
  await shot("05-object-page");
  log("uv block present:", await page.locator('[data-testid="uv"]').count());

  // --- Areas page
  await page.goto(`${BASE}/settings/areas`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  const areaEdit = page.locator("[data-area-room-edit]");
  log("areas room-edit pencils:", await areaEdit.count());
  if (await areaEdit.count()) {
    await areaEdit.first().click();
    await page.getByRole("dialog").waitFor();
    await shot("06-areas-room-editor");
    await page.keyboard.press("Escape");
  }

  // --- Staff commission
  await page.goto(`${BASE}/settings/users`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await shot("07-staff");
  console.log("[e2e] done");
  await browser.close();
})().catch(async (error) => {
  console.error("[e2e] FAILED", String(error).slice(0, 400), globalThis.__page?.url());
  try { await globalThis.__page?.screenshot({ path: `${OUT}/fail.png` }); } catch {}
  process.exit(1);
});
