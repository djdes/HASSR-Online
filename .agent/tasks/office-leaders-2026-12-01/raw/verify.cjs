// End-to-end check of the office-leaders fix on the local stand.
const { chromium, devices } = require("playwright");
const OUT = "/tmp/claude-0/-home-user-HASSR-Online/911f4918-f780-52bd-94fe-c5bd582594d3/scratchpad/shots";
const BASE = "http://localhost:3000";
const log = (...a) => console.log(...a);

async function login(browser, email, contextOptions) {
  const context = await browser.newContext({ locale: "ru-RU", ...contextOptions });
  const page = await context.newPage();
  page.on("pageerror", (e) => log("[pageerror]", e.message.slice(0, 200)));
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill("#email", email);
  await page.fill("#password", "Stand-12345");
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 180000 }), page.click("button[type=submit]")]);
  return { context, page };
}
const waitToast = async (page, text) => {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: text }).last();
  await toast.waitFor({ timeout: 30000 });
  return (await toast.innerText()).replace(/\s+/g, " ").trim();
};

(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });

  // ---- B. Company without objects, phone ----
  {
    const { context, page } = await login(browser, "solo@stand.local", { ...devices["iPhone 13"], deviceScaleFactor: 1 });
    await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
    const add = page.locator("[data-office-staff-add]");
    log("B1 add button:", await add.getAttribute("data-office-staff-add"), "|", (await add.innerText()).trim(), "| visible:", await add.isVisible());
    log("B1 leader links:", await page.locator("[data-office-staff-edit]").count());
    await page.screenshot({ path: `${OUT}/after-solo-mob-office.png`, fullPage: true });
    await add.click();
    await page.waitForURL(/settings\/users/, { timeout: 120000 });
    const dialog = page.locator("[role=dialog]");
    await dialog.waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    log("B2 url after open:", page.url().replace(BASE, ""));
    log("B2 dialog title:", (await dialog.locator("h2").first().innerText()).trim());
    await page.screenshot({ path: `${OUT}/after-solo-mob-add-step1.png` });
    await dialog.locator("#pos-name").fill("Директор");
    await dialog.getByRole("button", { name: "Добавить", exact: true }).click();
    await dialog.locator("#add-emp-pos").waitFor({ timeout: 30000 });
    log("B3 step2 position:", await dialog.locator("#add-emp-pos option:checked").innerText());
    await dialog.locator('input[placeholder="Введите ФИО сотрудника"]').fill("Петров Директор");
    await dialog.getByRole("button", { name: "Добавить", exact: true }).click();
    log("B3 toast:", await waitToast(page, "Сотрудник добавлен"));
    await page.keyboard.press("Escape");
    await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
    log("B4 office leaders:", JSON.stringify((await page.locator("[data-office-staff]").allInnerTexts()).map((s) => s.replace(/\s+/g, " "))));
    // Tap own card on the phone: edit dialog of the owner opens.
    const ownerCard = page.locator("[data-office-staff-edit]").filter({ hasText: "Мария Соло" });
    await ownerCard.click();
    await page.waitForURL(/settings\/users/, { timeout: 120000 });
    await dialog.waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    log("B5 url:", page.url().replace(BASE, ""), "| title:", (await dialog.locator("h2").first().innerText()).trim());
    log("B5 position options:", JSON.stringify(await dialog.locator("[data-testid=staff-edit-position] option").allInnerTexts()));
    await page.screenshot({ path: `${OUT}/after-solo-mob-edit.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/after-solo-mob-users.png`, fullPage: true });
    log("B6 unpositioned groups:", JSON.stringify(await page.locator("[data-staff-unpositioned]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-staff-unpositioned"), el.innerText.replace(/\s+/g, " ").slice(0, 120)]))));
    await context.close();
  }

  // ---- A. Company with objects and office, desktop ----
  {
    const { context, page } = await login(browser, "owner@stand.local", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
    const add = page.locator("[data-office-staff-add]");
    log("A1 add button:", await add.getAttribute("data-office-staff-add"), "|", (await add.innerText()).trim(), "| href:", await add.getAttribute("href"));
    await page.screenshot({ path: `${OUT}/after-desk-office.png`, fullPage: true });
    await page.goto(`${BASE}/settings/users?place=all`, { waitUntil: "networkidle", timeout: 240000 });
    await page.waitForTimeout(1500);
    const stats = await page.locator("text=/Всего сотрудников/").first().innerText();
    log("A2", stats.trim(), "| unpositioned:", JSON.stringify(await page.locator("[data-staff-unpositioned]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-staff-unpositioned"), el.innerText.replace(/\s+/g, " ").slice(0, 160)]))));
    await page.screenshot({ path: `${OUT}/after-desk-users-before.png`, fullPage: true });
    // Office → tap the owner card.
    await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
    await page.locator("[data-office-staff-edit]").filter({ hasText: "Олег Владелец" }).click();
    await page.waitForURL(/settings\/users/, { timeout: 120000 });
    const dialog = page.locator("[role=dialog]");
    await dialog.waitFor({ timeout: 60000 });
    await page.waitForTimeout(2000);
    log("A3 url:", page.url().replace(BASE, ""), "| title:", (await dialog.locator("h2").first().innerText()).trim());
    // Self-demotion is refused with a clear text.
    await dialog.locator("[data-testid=staff-edit-position]").selectOption({ label: "Сотрудники · Повар" });
    log("A4 hint:", (await dialog.locator("[data-testid=staff-edit-position-hint]").innerText()).trim());
    await page.screenshot({ path: `${OUT}/after-desk-self-demote-hint.png` });
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    log("A4 toast:", await waitToast(page, "Нельзя убрать себя из руководства"));
    await page.screenshot({ path: `${OUT}/after-desk-self-demote-toast.png` });
    // New management position for the owner.
    await dialog.locator("[data-testid=staff-edit-position]").selectOption({ label: "+ Новая должность…" });
    log("A5 chips pressed:", JSON.stringify(await dialog.locator("[role=group] button").evaluateAll((els) => els.map((el) => [el.innerText, el.getAttribute("aria-pressed")]))));
    await dialog.locator("[data-testid=staff-edit-new-position]").fill("Директор");
    await page.screenshot({ path: `${OUT}/after-desk-new-position.png` });
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    log("A5 toast:", await waitToast(page, "Сохранено"));
    await page.waitForTimeout(2500);
    log("A6 unpositioned after:", await page.locator("[data-staff-unpositioned]").count());
    await page.screenshot({ path: `${OUT}/after-desk-users-after.png`, fullPage: true });
    // Promote a cook to management (role follows).
    const row = page.locator("label").filter({ hasText: "Иванов Иван" }).first();
    if (!(await row.isVisible().catch(() => false))) {
      await page.getByRole("button", { name: /^Повар/ }).first().click();
    }
    await page.locator("label").filter({ hasText: "Иванов Иван" }).first().getByRole("button", { name: "Редактировать сотрудника" }).click();
    await dialog.waitFor({ timeout: 30000 });
    await dialog.locator("[data-testid=staff-edit-position]").selectOption({ label: "Руководство · Директор" });
    log("A7 hint:", (await dialog.locator("[data-testid=staff-edit-position-hint]").innerText()).trim());
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    log("A7 toast:", await waitToast(page, "Сохранено"));
    await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
    log("A8 office leaders:", JSON.stringify((await page.locator("[data-office-staff]").allInnerTexts()).map((s) => s.replace(/\s+/g, " "))));
    await page.screenshot({ path: `${OUT}/after-desk-office-final.png`, fullPage: true });
    await context.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
