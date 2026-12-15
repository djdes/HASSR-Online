// Browser check of /settings/backup (manager) and /settings/api (manager + cook) on the local DB.
const { chromium } = require("playwright");
const fs = require("node:fs");

const BASE = "http://localhost:3005";
const OUT = process.argv[2];
const data = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ` — ${String(extra).slice(0, 200)}` : ""}`);
};

async function login(browser, email) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "ru-RU" });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  await page.goto(`${BASE}/login`, { waitUntil: "load" });
  await page.fill("#email", email);
  await page.fill("#password", data.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 180_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  return { context, page };
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    // ---------- Manager: backups ----------
    const mgr = await login(browser, data.manager);
    mgr.page.on("pageerror", (error) => errors.push(`manager: ${error.message}`));
    check("вход руководителя", !mgr.page.url().includes("/login"), mgr.page.url());
    let response = await mgr.page.goto(`${BASE}/settings/backup`, { waitUntil: "load" });
    check("/settings/backup открывается руководителю", response.status() === 200, response.status());
    const card = mgr.page.getByTestId("journal-versions");
    await card.waitFor();
    check("заголовок «Резервные копии»", await mgr.page.getByRole("heading", { name: "Резервные копии" }).isVisible());
    const rows = mgr.page.getByTestId("journal-version-view");
    check("в списке 2 копии", (await rows.count()) === 2, await rows.count());
    check("удалённый документ помечен", await card.getByText("Документ удалён").first().isVisible());
    await mgr.page.screenshot({ path: `${OUT}/backup-list.png`, fullPage: true });

    // View the manual copy of the live document.
    const liveRow = card.locator("li, [data-version-row]").filter({ hasText: "Гигиена — декабрь" }).first();
    await liveRow.getByTestId("journal-version-view").click();
    const detail = mgr.page.getByTestId("journal-version-detail");
    await detail.waitFor();
    await detail.getByText("Изменено").first().waitFor();
    const detailText = await detail.innerText();
    check("окно «Посмотреть»: изменено/удалено/добавлено", /Изменено\s*1/.test(detailText) && /Удалено с тех пор\s*1/.test(detailText) && /Добавлено после\s*1/.test(detailText), detailText.replace(/\s+/g, " "));
    check("окно «Посмотреть»: имена сотрудников в отличиях", detailText.includes("Иван Повар") && detailText.includes("Мария Повар"));
    await mgr.page.screenshot({ path: `${OUT}/backup-detail.png` });
    await mgr.page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });

    // Restore the live document with «keep newer» on (default).
    await liveRow.getByTestId("journal-version-restore").click();
    const restoreDialog = mgr.page.getByTestId("journal-version-restore-dialog");
    await restoreDialog.waitFor();
    check("галочка «оставить записи» включена по умолчанию", (await restoreDialog.getByTestId("journal-version-keep-newer").getAttribute("data-state")) === "checked");
    await mgr.page.screenshot({ path: `${OUT}/backup-restore-dialog.png` });
    await restoreDialog.getByTestId("journal-version-restore-confirm").click();
    await mgr.page.getByText("Документ восстановлен", { exact: false }).first().waitFor({ timeout: 60_000 });
    check("восстановление: тост «Документ восстановлен»", true);
    await restoreDialog.waitFor({ state: "hidden" });
    await mgr.page.waitForTimeout(1500);
    check("после восстановления в списке появилась копия «Перед восстановлением»", await card.getByText("Перед восстановлением").first().isVisible());

    // Restore the deleted document.
    await mgr.page.getByTestId("journal-versions-deleted").click();
    await mgr.page.waitForTimeout(1500);
    const deletedRow = card.locator("li, [data-version-row]").filter({ hasText: "ноябрь" }).first();
    await deletedRow.getByTestId("journal-version-restore").click();
    await restoreDialog.waitFor();
    check("для удалённого документа галочки нет", (await restoreDialog.getByTestId("journal-version-keep-newer").count()) === 0);
    await restoreDialog.getByTestId("journal-version-restore-confirm").click();
    await mgr.page.getByText("Документ снова в журнале", { exact: false }).first().waitFor({ timeout: 60_000 });
    check("удалённый документ вернулся: тост «Документ снова в журнале»", true);
    response = await mgr.page.goto(`${BASE}/journals/hygiene/documents/${data.goneId}`, { waitUntil: "load" });
    check("вернувшийся документ открывается по старому адресу", response.status() === 200 && !(await mgr.page.getByText("404").first().isVisible().catch(() => false)), response.status());
    await mgr.page.screenshot({ path: `${OUT}/restored-document.png` });

    // «Сохранить копию сейчас».
    await mgr.page.goto(`${BASE}/settings/backup`, { waitUntil: "load" });
    await mgr.page.getByTestId("journal-versions-save").click();
    await mgr.page.locator("[data-sonner-toast]").first().waitFor({ timeout: 60_000 });
    check("«Сохранить копию сейчас» отвечает тостом", true, await mgr.page.locator("[data-sonner-toast]").first().innerText());

    // ---------- Manager: API page ----------
    response = await mgr.page.goto(`${BASE}/settings/api`, { waitUntil: "networkidle" });
    check("/settings/api руководителю", response.status() === 200, response.status());
    const toggle = mgr.page.getByTestId("staff-ai-keys-toggle");
    await toggle.waitFor();
    check("переключатель «ключи сотрудников» виден руководителю и включён", (await toggle.getAttribute("data-state")) === "checked");
    await toggle.scrollIntoViewIfNeeded();
    await mgr.page.screenshot({ path: `${OUT}/api-manager.png`, fullPage: true });

    // ---------- Cook: API page, own key ----------
    const cook = await login(browser, data.cook);
    cook.page.on("pageerror", (error) => errors.push(`cook: ${error.message}`));
    response = await cook.page.goto(`${BASE}/settings/api`, { waitUntil: "networkidle" });
    check("/settings/api открывается повару", response.status() === 200 && cook.page.url().includes("/settings/api"), `${response.status()} ${cook.page.url()}`);
    check("повар не видит переключатель руководителя", (await cook.page.getByTestId("staff-ai-keys-toggle").count()) === 0);
    check("повар видит «Мои ключи»", await cook.page.getByText("Мои ключи").first().isVisible().catch(() => false));
    await cook.page.screenshot({ path: `${OUT}/api-cook.png`, fullPage: true });
    response = await cook.page.goto(`${BASE}/settings/backup`, { waitUntil: "load" });
    check("повару «Резервные копии» закрыты", response.status() !== 200 || cook.page.url().includes("/journals") || (await cook.page.getByTestId("journal-versions").count()) === 0, `${response.status()} ${cook.page.url()}`);

    // Manager switches staff keys off → cook sees the blocked notice.
    await mgr.page.goto(`${BASE}/settings/api`, { waitUntil: "networkidle" });
    await mgr.page.getByTestId("staff-ai-keys-toggle").click();
    await mgr.page.locator("[data-sonner-toast]").first().waitFor({ timeout: 60_000 });
    check("руководитель выключил ключи сотрудников", (await mgr.page.getByTestId("staff-ai-keys-toggle").getAttribute("data-state")) === "unchecked");
    await cook.page.goto(`${BASE}/settings/api`, { waitUntil: "networkidle" });
    const cookText = await cook.page.locator("main").innerText();
    check("повар видит, что руководитель выключил ключи", /выключил|выключены/i.test(cookText));
    await cook.page.screenshot({ path: `${OUT}/api-cook-off.png`, fullPage: true });
    await mgr.page.getByTestId("staff-ai-keys-toggle").click();
    await mgr.page.waitForTimeout(1500);
  } catch (error) {
    check("сценарий без исключений", false, error.stack || error.message);
  } finally {
    check("на страницах нет ошибок JS", errors.length === 0, errors.join(" | "));
    fs.writeFileSync(`${OUT}/browser-check.json`, JSON.stringify(results, null, 2));
    await browser.close();
  }
  process.exit(results.every((item) => item.ok) ? 0 : 1);
})();
