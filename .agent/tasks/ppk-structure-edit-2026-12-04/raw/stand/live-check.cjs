/*
 * Live check of the PPK structure edit mode (spec ppk-structure-edit-2026-12-04, AC1–AC5, AC7, AC9)
 * against the local stand (next start on :3005, local haccp_smoke DB). Never runs against production.
 *
 *   node .agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs <data.json> <out-dir>
 *
 * <data.json> holds the stand logins ({ manager, cook, password }, written by setup.ts). If the
 * Playwright that `require` finds wants a browser build that is not installed, the preinstalled
 * Chromium (/opt/pw-browsers/chromium, or $PW_CHROMIUM) is used.
 */
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const BASE = process.env.STAND_URL || "http://localhost:3005";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("local stand only");
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const OUT = process.argv[3];
const SHOTS = path.join(OUT, "screens");
mkdirSync(SHOTS, { recursive: true });

const results = [];
let failed = 0;
function check(label, ok, extra) {
  if (!ok) failed += 1;
  results.push({ label, ok: Boolean(ok), ...(extra !== undefined ? { extra } : {}) });
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${extra !== undefined ? ` — ${typeof extra === "string" ? extra : JSON.stringify(extra)}` : ""}`);
}

const NOISE = /Download the React DevTools|favicon|Third-party cookie|translation-overrides/i;

function watchErrors(page, bag) {
  page.on("pageerror", (error) => bag.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !NOISE.test(message.text())) bag.push(`console: ${message.text().slice(0, 300)}`);
  });
}

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 180_000 });
  await page.fill("#email", email);
  await page.fill("#password", data.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
}

function themeInit(theme) {
  return `(() => {
    try {
      localStorage.setItem("wesetup-theme-mode", "${theme}");
      localStorage.setItem("wesetup-app-theme", "${theme}");
      localStorage.setItem("wesetup-theme-auto-schedule", "0");
    } catch {}
  })();`;
}

async function newContext(browser, { mobile = false, theme = "light", height = 1000 } = {}) {
  const options = mobile
    ? { ...devices["iPhone 13"], locale: "ru-RU" }
    : { viewport: { width: 1440, height }, deviceScaleFactor: 2, locale: "ru-RU" };
  const context = await browser.newContext(options);
  await context.addCookies([{ name: "wesetup-theme", value: theme, url: BASE }]);
  await context.addInitScript(themeInit(theme));
  return context;
}

/** Next PUT/DELETE of the structure; null on timeout (the check then fails instead of crashing). */
const structurePut = (page) =>
  page
    .waitForResponse((response) => response.url().endsWith("/api/production-control/structure") && ["PUT", "DELETE"].includes(response.request().method()), {
      timeout: 30_000,
    })
    .catch(() => null);

async function menuAction(page, trigger, name) {
  await page.locator(trigger).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function rowNumber(page, id) {
  return (await page.locator(`[data-ppk-edit-item="${id}"] span.tabular-nums`).first().innerText()).trim();
}

async function sectionIds(page, key) {
  return page.locator(`[data-ppk-edit-section="${key}"] [data-ppk-edit-item]`).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-ppk-edit-item")));
}

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

// React reveals streamed segments with a short delay: until then the page holds
// a hidden <div hidden id="S:n"> copy next to the shown one. Wait it out.
async function streamed(page) {
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'), null, { timeout: 60_000 });
}

async function shot(page, name, fullPage = true) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

async function apiLayout(page) {
  const response = await page.request.get(`${BASE}/api/production-control/structure`);
  return { status: response.status(), body: await response.json().catch(() => null) };
}

async function launch() {
  try {
    return await chromium.launch();
  } catch (error) {
    if (!/Executable doesn't exist/.test(String(error?.message))) throw error;
    return chromium.launch({ executablePath: process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium" });
  }
}

/** Mouse drag by the handle to a point of the target box (`fraction` of its height); resolves with the save response. */
async function dragTo(page, id, selector, fraction) {
  const handle = await page.locator(`[data-ppk-edit-handle="${id}"]`).boundingBox();
  const target = await page.locator(selector).boundingBox();
  const x0 = handle.x + handle.width / 2;
  const y0 = handle.y + handle.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0, y0 + 12, { steps: 4 });
  await page.mouse.move(target.x + Math.min(target.width / 2, 200), target.y + target.height * fraction, { steps: 25 });
  await page.waitForTimeout(300);
  const put = structurePut(page);
  await page.mouse.up();
  return put;
}

async function scrollTo(page, selector, offset) {
  await page.evaluate(
    ([sel, off]) => {
      const node = document.querySelector(sel);
      window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - off);
    },
    [selector, offset],
  );
  await page.waitForTimeout(200);
}

/** Section of the item on the overview (waits up to 30 s for the expected one after «Готово»). */
async function overviewSection(page, id, expected) {
  await page
    .waitForFunction(
      ([itemId, key]) => document.querySelector(`[data-ppk-item="${itemId}"]`)?.closest("[data-ppk-section]")?.getAttribute("data-ppk-section") === key,
      [id, expected],
      { timeout: 30_000 },
    )
    .catch(() => null);
  await streamed(page).catch(() => null);
  return page.evaluate(
    (itemId) => document.querySelector(`[data-ppk-item="${itemId}"]`)?.closest("[data-ppk-section]")?.getAttribute("data-ppk-section") ?? null,
    id,
  );
}

(async () => {
  const browser = await launch();
  const errors = [];

  // ─── Desktop, light: the whole edit flow ───
  const desk = await newContext(browser, { height: 2400 });
  const page = await desk.newPage();
  watchErrors(page, errors);
  await login(page, data.manager);
  check("вход руководителя", !page.url().includes("/login"), page.url());

  // Start from the standard structure.
  const reset = await page.request.delete(`${BASE}/api/production-control/structure`);
  check("исходно: стандартная структура (DELETE 200)", reset.status() === 200, reset.status());

  await page.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });

  await streamed(page);
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  const readinessBefore = await page.locator("[data-ppk-readiness] p").first().innerText();
  check("обзор: 32 пункта до правки", /из 32/.test(readinessBefore), readinessBefore);
  check("обзор: кнопка «Изменить структуру»", (await page.locator("[data-ppk-structure-edit]").count()) === 1);
  await shot(page, "01-overview-standard-desktop-light", false);

  await page.locator("[data-ppk-structure-edit]").click();
  await page.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
  check("режим правки открыт", true);
  check("основа помечена замком (10 пунктов)", (await page.locator("[data-ppk-edit-core]").count()) === 10, await page.locator("[data-ppk-edit-core]").count());
  await shot(page, "02-editor-standard-desktop-light");

  // AC1: rename an item.
  await menuAction(page, '[data-ppk-edit-item-menu="1-9"]', "Переименовать");
  await page.locator("#prompt-async-input").fill("  Термины   и сокращения ");
  let saved = structurePut(page);
  await page.locator('[data-testid="prompt-async-host"]').getByRole("button", { name: "Сохранить" }).click();
  check("переименование пункта сохранено (PUT 200)", (await saved)?.status() === 200);
  const renamedRow = await page.locator('[data-ppk-edit-item="1-9"]').innerText();
  check("своё название показано, стандартное — подписью", /Термины и сокращения/.test(renamedRow) && /Стандартное название/.test(renamedRow), renamedRow);

  // AC1: too long title is refused on the client.
  await menuAction(page, '[data-ppk-edit-item-menu="1-8"]', "Переименовать");
  await page.locator("#prompt-async-input").fill("а".repeat(301));
  const tooLong = await page.locator('[data-testid="prompt-async-host"]').innerText();
  check("длиннее 300 знаков — ошибка в окне, кнопка заблокирована", /Не длиннее 300 знаков/.test(tooLong) &&
    (await page.locator('[data-testid="prompt-async-host"]').getByRole("button", { name: "Сохранить" }).isDisabled()), tooLong.slice(-120));
  await page.keyboard.press("Escape");

  // AC2: core item cannot be removed.
  await page.locator('[data-ppk-edit-item-menu="1-1"]').click();
  const coreEntry = page.getByRole("menuitem", { name: "Удалить нельзя: основа программы" });
  check("у основы (1.1) удаление неактивно", (await coreEntry.getAttribute("aria-disabled")) === "true" || (await coreEntry.getAttribute("data-disabled")) !== null);
  await shot(page, "03-core-item-menu-desktop-light", false);
  await page.keyboard.press("Escape");

  // AC2: remove 2-5 (flowcharts) with confirmation; restore from the list; remove again.
  await menuAction(page, '[data-ppk-edit-item-menu="2-5"]', "Удалить из программы");
  const confirmText = await page.locator('[aria-labelledby="confirm-dialog-title"]').innerText();
  check("подтверждение удаления объясняет, что данные останутся", /Данные и файлы пункта останутся/.test(confirmText), confirmText.slice(0, 200));
  saved = structurePut(page);
  await page.locator('[aria-labelledby="confirm-dialog-title"]').getByRole("button", { name: "Удалить", exact: true }).click();
  check("удаление сохранено", (await saved)?.status() === 200);
  check("удалённый пункт — в «Удалённых пунктах»", (await page.locator('[data-ppk-edit-hidden-item="2-5"]').count()) === 1);
  check("номера пересчитаны: 2-6 стал 2.5", (await rowNumber(page, "2-6")) === "2.5", await rowNumber(page, "2-6"));
  saved = structurePut(page);
  await page.locator('[data-ppk-edit-restore="2-5"]').click();
  await saved;
  check("«Вернуть» ставит пункт на прежнее место (2.5)", (await rowNumber(page, "2-5")) === "2.5", await rowNumber(page, "2-5"));
  await menuAction(page, '[data-ppk-edit-item-menu="2-5"]', "Удалить из программы");
  saved = structurePut(page);
  await page.locator('[aria-labelledby="confirm-dialog-title"]').getByRole("button", { name: "Удалить", exact: true }).click();
  await saved;

  // AC3: move to another section via menu (submenu).
  await page.locator('[data-ppk-edit-item-menu="3-4"]').click();
  await page.getByRole("menuitem", { name: "Перенести в раздел" }).hover();
  saved = structurePut(page);
  await page.getByRole("menuitem", { name: /^1\. Первичная информация/ }).click();
  await saved;
  const primaryAfterMove = await sectionIds(page, "primary");
  check("«Перенести в раздел» — в конец раздела 1 (1.10)", primaryAfterMove.at(-1) === "3-4" && (await rowNumber(page, "3-4")) === "1.10", primaryAfterMove);

  // AC3: up.
  saved = structurePut(page);
  await menuAction(page, '[data-ppk-edit-item-menu="1-2"]', "Выше");
  await saved;
  check("«Выше»: 1-2 стал 1.1, 1-1 — 1.2", (await rowNumber(page, "1-2")) === "1.1" && (await rowNumber(page, "1-1")) === "1.2");

  // AC3: drag within a section (mouse).
  async function drag(id, targetId, position = 0.25) {
    const handle = await page.locator(`[data-ppk-edit-handle="${id}"]`).boundingBox();
    const target = await page.locator(`[data-ppk-edit-item="${targetId}"]`).boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - 12, { steps: 4 });
    await page.mouse.move(target.x + target.width / 2, target.y + target.height * position, { steps: 25 });
    await page.waitForTimeout(250);
    const put = structurePut(page);
    await page.mouse.up();
    return put;
  }
  check("перетаскивание мышью внутри раздела сохранено", (await drag("1-9", "1-8"))?.status() === 200);
  const primaryAfterDrag = await sectionIds(page, "primary");
  check("перетаскивание: 1-9 перед 1-8", primaryAfterDrag.indexOf("1-9") === primaryAfterDrag.indexOf("1-8") - 1, primaryAfterDrag);

  // AC3: drag into another section (mouse): app-6 to the top of section 3 (both rows on screen).
  await page.evaluate(() => {
    const row = document.querySelector('[data-ppk-edit-item="3-1"]');
    window.scrollTo(0, window.scrollY + row.getBoundingClientRect().top - 150);
  });
  await page.waitForTimeout(200);
  check("перетаскивание мышью в другой раздел сохранено", (await drag("app-6", "3-1", 0.2))?.status() === 200);
  const prpAfterDrag = await sectionIds(page, "prp");
  check("перетаскивание: приложение № 6 — первым в разделе 3 (3.1)", prpAfterDrag[0] === "app-6" && (await rowNumber(page, "app-6")) === "3.1", prpAfterDrag);

  // AC3: keyboard drag within the appendix.
  await page.locator('[data-ppk-edit-handle="app-5"]').focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(250);
  saved = structurePut(page);
  await page.keyboard.press("Space");
  check("перетаскивание с клавиатуры сохранено", (await saved)?.status() === 200);
  const appendixAfterKeys = await sectionIds(page, "appendix");
  check("клавиатура: приложение № 5 перед № 4", appendixAfterKeys.indexOf("app-5") < appendixAfterKeys.indexOf("app-4"), appendixAfterKeys);

  // AC1/AC3: rename a section and move a section up.
  await menuAction(page, '[data-ppk-edit-section-menu="plan"]', "Переименовать раздел");
  // A title other than the standard «План ХАССП», so the checks below prove the own title is used.
  await page.locator("#prompt-async-input").fill("План ХАССП предприятия");
  saved = structurePut(page);
  await page.locator('[data-testid="prompt-async-host"]').getByRole("button", { name: "Сохранить" }).click();
  check("переименование раздела сохранено (PUT 200)", (await saved)?.status() === 200);
  saved = structurePut(page);
  await menuAction(page, '[data-ppk-edit-section-menu="prp"]', "Раздел выше");
  await saved;
  const sectionHeads = await page.locator("[data-ppk-edit-section] h3").allInnerTexts();
  check("разделы: 3-й поднят на 2-е место, «План ХАССП предприятия» стал 3-м, «Приложения» последние", /^2\. /.test(sectionHeads[1]) && /^3\. План ХАССП предприятия/.test(sectionHeads[2]) && /Приложения/.test(sectionHeads[3]), sectionHeads);
  const sectionMenuAppendix = await page.locator('[data-ppk-edit-section-menu="appendix"]').count();
  check("у «Приложений» нет меню раздела (всегда последние)", sectionMenuAppendix === 0);
  await shot(page, "04-editor-changed-desktop-light");

  const status = await page.locator("[data-ppk-edit-status]").innerText();
  check("строка состояния: «Сохранено»", /Сохранено/.test(status), status);

  // Server state after the edits.
  const stored = await apiLayout(page);
  const hiddenIds = (stored.body?.layout?.items ?? []).filter((item) => item.hidden).map((item) => item.id);
  check("API GET: удалён только 2-5", JSON.stringify(hiddenIds) === JSON.stringify(["2-5"]), hiddenIds);

  // «Готово»: the overview follows the new structure.
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  const readinessAfter = await page.locator("[data-ppk-readiness] p").first().innerText();
  check("прогресс: 31 пункт (удалённый не считается)", /из 31/.test(readinessAfter), readinessAfter);
  check("обзор: удалённого пункта нет", (await page.locator('[data-ppk-item="2-5"]').count()) === 0);
  const termsLink = await page.locator('[data-ppk-item="1-9"]').innerText();
  check("обзор: своё название пункта", /Термины и сокращения/.test(termsLink), termsLink);
  const sectionTitles = await page.locator("[data-ppk-section] h3").allInnerTexts();
  check("обзор: разделы в своём порядке и со своим названием", /^3\. План ХАССП предприятия/.test(sectionTitles[2] ?? ""), sectionTitles);
  const next = page.locator("[data-ppk-next-item]");
  const nextText = (await next.count()) ? await next.innerText() : "";
  check("«Следующий пункт» — первый незаполненный по своей структуре", (await next.getAttribute("data-ppk-next-item")) === "1-2" && /1\.1 /.test(nextText), nextText.split("\n")[0]);
  await shot(page, "05-overview-custom-desktop-light", false);

  // Item window from the overview: number and own title in the header.
  await page.locator('[data-ppk-item="1-9"]').click();
  const dialog = page.locator("[data-ppk-item-dialog]");
  await dialog.waitFor({ timeout: 60_000 });
  const dialogTitle = await dialog.locator("h2").first().innerText();
  check("окно пункта: номер и своё название", /Термины и сокращения/.test(dialogTitle) && /1\.\d+/.test(dialogTitle), dialogTitle);
  await shot(page, "06-item-modal-renamed-desktop-light", false);
  await page.keyboard.press("Escape");
  await page.waitForURL(`${BASE}/production-control`, { timeout: 30_000 });

  // Hidden item page: notice and «Вернуть в программу».
  await page.goto(`${BASE}/production-control/item/2-5`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  const notice = page.locator('[data-ppk-item-hidden="2-5"]');
  check("страница удалённого пункта: пометка", (await notice.count()) === 1);
  await shot(page, "07-item-page-hidden-desktop-light", false);

  // AC7: PDF follows the structure (before restoring 2-5).
  const pdf = await page.request.get(`${BASE}/api/production-control/program/pdf`, { timeout: 180_000 });
  check("PDF программы: 200", pdf.status() === 200, pdf.status());
  const pdfPath = path.join(OUT, "program-custom.pdf");
  writeFileSync(pdfPath, await pdf.body());
  const text = execFileSync("pdftotext", ["-layout", "-f", "1", "-l", "4", pdfPath, "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
  writeFileSync(path.join(OUT, "program-custom-toc.txt"), text);
  check("PDF: своё название пункта в содержании", /Термины и сокращения/.test(text));
  check("PDF: своё название раздела", /\d\.\s+План ХАССП предприятия/.test(text), text.match(/\d\.\s+План ХАССП[^\n]*/)?.[0]);
  check("PDF: блок-схем нет в содержании", !/блок-схем/i.test(text));
  check("PDF: перенесённое приложение № 6 — пункт 2.1 (раздел 3 поднят на 2-е место)", /2\.1\.\s+Рабочие инструкции/.test(text), text.match(/\d\.\d+\.\s+Рабочие инструкции/)?.[0]);

  const restored = structurePut(page);
  await notice.getByRole("button", { name: "Вернуть в программу" }).click();
  check("«Вернуть в программу» сохранено", (await restored)?.status() === 200);
  await page.waitForFunction(() => !document.querySelector('[data-ppk-item-hidden="2-5"]'), null, { timeout: 30_000 });
  const pageTitle = await page.locator("h1").first().innerText();
  check("после возврата: номер в шапке пункта", /\d\.\d+/.test(pageTitle), pageTitle);

  // AC1/AC2 API guards.
  const coreHidden = await page.request.put(`${BASE}/api/production-control/structure`, {
    data: { layout: { sections: [], items: [{ id: "1-1", section: "primary", title: null, hidden: true }] } },
  });
  check("API: основа не удаляется (400)", coreHidden.status() === 400, await coreHidden.text());
  const longTitle = await page.request.put(`${BASE}/api/production-control/structure`, {
    data: { layout: { sections: [], items: [{ id: "1-2", section: "primary", title: "x".repeat(301), hidden: false }] } },
  });
  check("API: название длиннее 300 — 400", longTitle.status() === 400, await longTitle.text());

  // ─── Desktop, dark ───
  const deskDark = await newContext(browser, { theme: "dark", height: 2400 });
  const dark = await deskDark.newPage();
  watchErrors(dark, errors);
  await login(dark, data.manager);
  await dark.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });
  await streamed(dark);
  await dark.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  await dark.locator("[data-ppk-structure-edit]").click();
  await dark.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
  check("тёмная тема: включена", (await dark.evaluate(() => document.querySelector(".app-shell")?.getAttribute("data-app-theme"))) === "dark");
  await shot(dark, "08-editor-desktop-dark");
  await dark.locator('[data-ppk-edit-item-menu="1-5"]').click();
  await shot(dark, "09-item-menu-desktop-dark", false);
  await dark.keyboard.press("Escape");
  await deskDark.close();

  // ─── Phone 390 px, light and dark ───
  for (const theme of ["light", "dark"]) {
    const phoneContext = await newContext(browser, { mobile: true, theme });
    const phone = await phoneContext.newPage();
    watchErrors(phone, errors);
    await login(phone, data.manager);
    await phone.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });
    await streamed(phone);
    await phone.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
    await phone.locator("[data-ppk-structure-edit]").click();
    await phone.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
    check(`телефон (${theme}): ширина 390`, phone.viewportSize().width === 390, phone.viewportSize());
    check(`телефон (${theme}): нет горизонтальной прокрутки в правке`, (await overflow(phone)) <= 1, await overflow(phone));
    const bar = await phone.locator("[data-ppk-edit-done]").evaluate((el) => {
      const box = el.parentElement.getBoundingClientRect();
      const reset = el.parentElement.querySelector("[data-ppk-edit-reset]").getBoundingClientRect();
      return { height: Math.round(box.height), resetWidth: Math.round(reset.width), sameRow: Math.abs(reset.top - el.getBoundingClientRect().top) < 2 };
    });
    check(`телефон (${theme}): панель «Готово» компактная (≤ 110 px, сброс и «Готово» в одну строку)`, bar.height <= 110 && bar.sameRow && bar.resetWidth <= 44, bar);
    await shot(phone, `10-editor-phone-${theme}`, false);
    await shot(phone, `11-editor-phone-${theme}-full`);
    await phone.locator('[data-ppk-edit-item-menu="1-3"]').click();
    await phone.waitForTimeout(400);
    const sheet = await phone.locator("body").innerText();
    check(`телефон (${theme}): меню — лист снизу с действиями`, /Перенести в раздел/i.test(sheet) && /Удалить из программы/i.test(sheet));
    await shot(phone, `12-item-sheet-phone-${theme}`, false);
    await phone.getByRole("button", { name: /Закрыть/ }).last().click();
    // The sheet animates out (~0.5 s); its overlay takes touches until it is gone.
    await phone.locator("[data-vaul-overlay]").waitFor({ state: "detached", timeout: 10_000 });
    if (theme === "light") {
      // Touch drag (pointer events from real touch input): 1-4 above 1-3.
      const client = await phoneContext.newCDPSession(phone);
      await phone.locator('[data-ppk-edit-handle="1-4"]').scrollIntoViewIfNeeded();
      const handle = await phone.locator('[data-ppk-edit-handle="1-4"]').boundingBox();
      const target = await phone.locator('[data-ppk-edit-item="1-3"]').boundingBox();
      const x = handle.x + handle.width / 2;
      const y0 = handle.y + handle.height / 2;
      const y1 = target.y + target.height * 0.2;
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
      for (let step = 1; step <= 20; step += 1) {
        await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * step) / 20 }] });
        await phone.waitForTimeout(16);
      }
      await phone.waitForTimeout(250);
      const put = structurePut(phone);
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      check("телефон: перетаскивание пальцем сохранено", (await put)?.status() === 200);
      const ids = await sectionIds(phone, "primary");
      check("телефон: 1-4 перед 1-3 после перетаскивания пальцем", ids.indexOf("1-4") === ids.indexOf("1-3") - 1, ids);
    }
    await phone.locator("[data-ppk-edit-done]").click();
    await phone.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
    check(`телефон (${theme}): нет горизонтальной прокрутки на обзоре`, (await overflow(phone)) <= 1, await overflow(phone));
    await shot(phone, `13-overview-phone-${theme}`, false);
    await phoneContext.close();
  }

  // ─── Classic view uses the same structure ───
  await desk.addCookies([{ name: "ppk-overview", value: "classic", url: BASE }]);
  await page.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  await page.locator('[data-ppk-overview="classic"]').waitFor({ timeout: 60_000 });
  const classicTerms = await page.locator('[data-ppk-item="1-9"]').innerText();
  check("прежний вид: своё название и номер", /Термины и сокращения/.test(classicTerms), classicTerms);
  check("прежний вид: кнопка «Изменить структуру»", (await page.locator("[data-ppk-structure-edit]").count()) === 1);
  await page.locator("[data-ppk-structure-edit]").click();
  await page.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
  await shot(page, "14-editor-from-classic-desktop-light", false);

  // AC4: reset with confirmation.
  await page.locator("[data-ppk-edit-reset]").click();
  const resetText = await page.locator('[aria-labelledby="confirm-dialog-title"]').innerText();
  check("сброс: подтверждение", /стандартн/i.test(resetText), resetText.slice(0, 160));
  saved = structurePut(page);
  await page.locator('[aria-labelledby="confirm-dialog-title"]').getByRole("button", { name: "Вернуть", exact: true }).click();
  check("сброс сохранён (DELETE 200)", (await saved)?.status() === 200);
  check("после сброса — кнопка сброса неактивна", await page.locator("[data-ppk-edit-reset]").isDisabled());
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator('[data-ppk-overview="classic"]').waitFor({ timeout: 60_000 });
  const classicAfterReset = await page.locator('[data-ppk-item="1-9"]').innerText();
  check("после сброса: стандартное название 1.9", /^1\.9/.test(classicAfterReset.trim()) && !/Термины и сокращения/.test(classicAfterReset), classicAfterReset);
  const afterReset = await apiLayout(page);
  check("после сброса: API — стандартная структура", afterReset.body?.layout?.items?.every((item) => !item.hidden && !item.title));
  await desk.clearCookies({ name: "ppk-overview" });

  // ─── AC3: drags that end where the item already stands after crossing into another section ───
  // (a drop into an empty section, a release just below the last row of the previous section).
  const API = `${BASE}/api/production-control/structure`;
  const standardLayout = (await (await page.request.delete(API)).json()).layout;
  async function openEditor(layout) {
    if (layout) {
      const put = await page.request.put(API, { data: { layout } });
      if (put.status() !== 200) throw new Error(`setup PUT ${put.status()} ${await put.text()}`);
    } else {
      await page.request.delete(API);
    }
    await page.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });
    await streamed(page);
    await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
    await page.locator("[data-ppk-structure-edit]").click();
    await page.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
  }
  const dragCases = [
    {
      label: "в пустой раздел «Приложения» (3-4)",
      layout: { sections: standardLayout.sections, items: standardLayout.items.map((item) => (item.section === "appendix" ? { ...item, hidden: true } : item)) },
      id: "3-4",
      target: '[data-ppk-edit-section="appendix"] p',
      fraction: 0.5,
      section: "appendix",
      shot: "15-drag-into-empty-section-desktop-light",
    },
    {
      label: "в пустой раздел 2 (1-9)",
      layout: { sections: standardLayout.sections, items: standardLayout.items.map((item) => (item.section === "plan" ? { ...item, section: "prp" } : item)) },
      id: "1-9",
      target: '[data-ppk-edit-section="plan"] p',
      fraction: 0.5,
      section: "plan",
    },
    { label: "под последний пункт раздела 3 (app-1)", layout: null, id: "app-1", target: '[data-ppk-edit-item="3-7"]', fraction: 1.15, section: "prp", shot: "16-drag-to-section-end-desktop-light" },
    { label: "под последний пункт раздела 1 (2-1)", layout: null, id: "2-1", target: '[data-ppk-edit-item="1-9"]', fraction: 1.15, section: "primary" },
  ];
  for (const drop of dragCases) {
    await openEditor(drop.layout);
    await scrollTo(page, drop.target, 1100);
    const put = await dragTo(page, drop.id, drop.target, drop.fraction);
    check(`перетаскивание ${drop.label}: сохранено (PUT 200)`, put?.status() === 200, put ? put.status() : "запроса нет");
    const shown = await sectionIds(page, drop.section);
    check(`перетаскивание ${drop.label}: в редакторе — в разделе «${drop.section}»`, shown.includes(drop.id), shown);
    if (drop.shot) await shot(page, drop.shot, false);
    const entry = (await apiLayout(page)).body?.layout?.items?.find((row) => row.id === drop.id);
    check(`перетаскивание ${drop.label}: API — раздел «${drop.section}»`, entry?.section === drop.section && !entry?.hidden, entry);
    await page.locator("[data-ppk-edit-done]").click();
    const onOverview = await overviewSection(page, drop.id, drop.section);
    check(`перетаскивание ${drop.label}: обзор после «Готово» — раздел «${drop.section}»`, onOverview === drop.section, onOverview);
  }
  check("после случаев перетаскивания: стандартная структура (DELETE 200)", (await page.request.delete(API)).status() === 200);

  // ─── AC5: cook has no access ───
  const cookContext = await newContext(browser);
  const cook = await cookContext.newPage();
  await login(cook, data.cook);
  const cookGet = await cook.request.get(`${BASE}/api/production-control/structure`);
  const cookPut = await cook.request.put(`${BASE}/api/production-control/structure`, { data: { layout: { sections: [], items: [] } } });
  check("повар: GET 403", cookGet.status() === 403, cookGet.status());
  check("повар: PUT 403", cookPut.status() === 403, cookPut.status());
  await cookContext.close();

  check("нет ошибок страницы и консоли", errors.length === 0, errors.slice(0, 5));
  await browser.close();
  writeFileSync(path.join(OUT, "live-check.json"), JSON.stringify({ base: BASE, failed, results }, null, 2));
  console.log(`\n${failed === 0 ? "ALL PASS" : `FAILED: ${failed}`} (${results.length} checks)`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((error) => {
  console.error(error);
  writeFileSync(path.join(OUT, "live-check.json"), JSON.stringify({ base: BASE, failed: failed + 1, crashed: String(error?.stack || error), results }, null, 2));
  process.exit(1);
});
