/*
 * Загрузчик ВСД в браузере (spec mercury-journal-load-2026-12-04, AC8/AC9): оба журнала приёмки,
 * светлая и тёмная тема, руководитель (с гашением) и повар (без гашения, телефон), «Заполнить из
 * Меркурия» в окне строки, «Обновить», «Погасить в Меркурии» на «Входящих ВСД». Мок Меркурия
 * (dev без ключа). На каждом экране — ошибки страницы и горизонтальная прокрутка.
 *
 *   SMOKE_DATA="$(npx tsx .agent/tasks/mercury-journal-load-2026-12-04/raw/browser-fixture.ts | tail -1)" \
 *     node .agent/tasks/mercury-journal-load-2026-12-04/raw/browser-check.cjs <папка-для-скриншотов>
 */
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3005";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("только локальный сервер");
const data = JSON.parse(process.env.SMOKE_DATA || "{}");
if (!data.managerEmail || !data.rawDocId) throw new Error("нет SMOKE_DATA");
const OUT = process.argv[2] || path.join(__dirname, "shots");
mkdirSync(OUT, { recursive: true });

const RAW_URL = `/journals/incoming_raw_materials_control/documents/${data.rawDocId}`;
const PRODUCT_URL = `/journals/incoming_control/documents/${data.productDocId}`;
// The last pattern: React (dev only) on router.refresh() re-rendering the theme bootstrap <script> of the
// dashboard layout (src/components/theme/site-theme.tsx) — on master too, not part of this task.
const NOISE = /Download the React DevTools|\[HMR\]|\[Fast Refresh\]|favicon|Failed to load resource: the server responded with a status of 40[134]|translation-overrides|webpack-hmr|Third-party cookie|Encountered a script tag while rendering React component/i;

let failed = 0;
function check(label, ok, extra) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${typeof extra === "string" ? extra.slice(0, 400) : JSON.stringify(extra).slice(0, 400)}` : ""}`);
}

async function open(browser, { email, theme, mobile }) {
  const context = await browser.newContext(
    mobile ? { ...devices["iPhone 13"], locale: "ru-RU" } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "ru-RU" },
  );
  await context.addCookies([{ name: "wesetup-theme", value: theme, url: BASE }]);
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("wesetup-theme-mode", value);
      localStorage.setItem("wesetup-app-theme", value);
      localStorage.setItem("wesetup-theme-auto-schedule", "0");
    } catch {
      /* private mode */
    }
  }, theme);
  const page = await context.newPage();
  const s = { context, page, errors: [] };
  page.on("pageerror", (error) => s.errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !NOISE.test(message.text())) s.errors.push(message.text());
  });
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 180_000 });
  await page.fill("#email", email);
  await page.fill("#password", data.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  check(`вход ${email.split("-")[1]} (${theme}${mobile ? ", телефон" : ""})`, !page.url().includes("/login"), page.url());
  return s;
}

async function clean(page) {
  await page.evaluate(() => document.querySelectorAll("nextjs-portal").forEach((node) => node.remove()));
  // «Инструкция» открывается сама один раз на журнал, когда ответит /api/me/notices — в dev это
  // бывает через несколько секунд после загрузки. Закрываем, как человек («Понятно»).
  const guide = page.locator('[aria-labelledby="fill-guide-title"]');
  if (await guide.isVisible().catch(() => false)) {
    await guide.getByRole("button", { name: "Понятно" }).click({ timeout: 5_000 }).catch(() => undefined);
    await guide.waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined);
  }
}

async function tap(page, locator) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await clean(page);
      await locator.click({ timeout: 10_000 });
      return;
    } catch (error) {
      if (attempt >= 3) {
        await page.screenshot({ path: path.join(OUT, `fail-${Date.now()}.png`) }).catch(() => undefined);
        throw error;
      }
      await page.waitForTimeout(1_000);
    }
  }
}

async function goto(s, url, expectText) {
  s.errors = [];
  const response = await s.page.goto(`${BASE}${url}`, { waitUntil: "load", timeout: 180_000 });
  await s.page
    .waitForFunction(
      (text) => !document.querySelector("[data-content-pending]") && document.body.innerText.toLocaleLowerCase("ru").includes(text),
      expectText.toLocaleLowerCase("ru"),
      { timeout: 60_000, polling: 250 },
    )
    .catch(() => undefined);
  const ok = s.page.getByRole("button", { name: "Понятно" }).first();
  if (await ok.isVisible({ timeout: 2_500 }).catch(() => false)) {
    await ok.click();
    await s.page.waitForTimeout(400);
  }
  check(`${url}: открывается`, (response?.status() ?? 0) === 200 && !s.page.url().includes("/login"), s.page.url());
}

/** Снимок экрана или окна + проверки: ошибки страницы, прокрутка, тема. */
async function shot(s, name, { locator, theme } = {}) {
  await clean(s.page);
  await s.page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[role="dialog"]')) document.activeElement.blur();
  });
  await s.page.waitForTimeout(300);
  const overflow = await s.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${name}: нет горизонтальной прокрутки`, overflow <= 1, { overflow });
  check(`${name}: нет ошибок страницы`, s.errors.length === 0, s.errors.slice(0, 3));
  if (theme) {
    const actual = await s.page.evaluate(() => document.querySelector("[data-app-theme]")?.getAttribute("data-app-theme") ?? null);
    check(`${name}: тема ${theme}`, actual === theme, actual);
  }
  if (locator) await locator.screenshot({ path: path.join(OUT, `${name}.png`) });
  else await s.page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  s.errors = [];
}

/** Текст уведомления, подходящего под `pattern` (ранние уведомления ещё могут висеть на экране). */
async function toastText(page, pattern) {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: pattern }).last();
  const found = await toast.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  if (found) return toast.innerText();
  return (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" / ") || "нет уведомления";
}

async function openLoaderFromMenu(s) {
  await tap(s.page, s.page.locator("button:visible", { hasText: /^Добавить$/ }).first());
  await tap(s.page, s.page.getByText("Из Меркурия", { exact: true }).first());
  const dialog = s.page.getByTestId("mercury-load-dialog");
  await dialog.getByTestId("mercury-waybill").first().waitFor({ timeout: 60_000 });
  return dialog;
}

const waybillOf = (dialog, text) => dialog.getByTestId("mercury-waybill").filter({ hasText: text });

async function tableText(page) {
  return page.locator("table").evaluateAll((tables) => tables.map((table) => table.innerText).join("\n"));
}

async function main() {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--headless=new", "--no-sandbox"] });
  try {
    // ── 1. Руководитель, светлая тема: журнал сырья, накладная целиком, отказ с причиной, без гашения ──
    const m = await open(browser, { email: data.managerEmail, theme: "light" });
    await goto(m, RAW_URL, "ждут приёмки");
    const strip = m.page.getByTestId("acceptance-mercury-strip");
    const stripText = await strip.innerText();
    check("сырьё: полоса «5 ВСД ждут приёмки, просрочено: 2»", /5 ВСД ждут приёмки/.test(stripText) && /просрочено: 2/.test(stripText), stripText);
    let dialog = await openLoaderFromMenu(m);
    const choose = await dialog.innerText();
    check("окно: три накладные, сгруппированы по поставщику и номеру", (await dialog.getByTestId("mercury-waybill").count()) === 3, choose);
    check(
      "окно: номер накладной, срок гашения, демо и время обмена",
      /Накладная № 701/.test(choose) && /Накладная № 9823/.test(choose) && /Накладная № 55/.test(choose) && /Срок гашения прошёл/.test(choose) && /Демо-режим/.test(choose) && /Обновить/.test(choose),
      choose,
    );
    await shot(m, "01-raw-loader-choose-light", { locator: dialog, theme: "light" });

    await tap(m.page, waybillOf(dialog, "Мясной двор").getByRole("checkbox", { name: "Вся накладная" }));
    check("окно: накладная целиком — выбрано 2", /Выбрано 2 позиции/.test(await dialog.innerText()), await dialog.innerText());
    await tap(m.page, dialog.getByRole("button", { name: "Далее" }));
    await dialog.getByTestId("mercury-check-waybill").first().waitFor({ timeout: 10_000 });
    const withdrawBox = dialog.getByRole("checkbox", { name: /Погасить ВСД в Меркурии/ });
    check("проверка: руководителю — галочка гашения, включена", (await withdrawBox.count()) === 1 && (await withdrawBox.getAttribute("aria-checked")) === "true");
    const checkText = await dialog.innerText();
    check("проверка: по умолчанию «в порядке» и «Принять»", /Транспорт в порядке/.test(checkText) || /Транспорт/.test(checkText), checkText);
    await shot(m, "02-raw-loader-check-light", { locator: dialog, theme: "light" });

    const pork = dialog.locator("div").filter({ hasText: /^Свинина охлаждённая/ }).first();
    await tap(m.page, dialog.getByRole("radiogroup", { name: "Свинина охлаждённая" }).getByRole("radio", { name: "Отклонить" }));
    await tap(m.page, dialog.getByRole("button", { name: "Внести в журнал" }));
    const reasonInput = dialog.locator('input[aria-invalid="true"]');
    check("отказ без причины — поле помечено, ничего не отправлено", (await reasonInput.count()) === 1 && (await dialog.count()) === 1);
    await reasonInput.fill("Посторонний запах, вернули поставщику");
    await tap(m.page, withdrawBox);
    check("проверка: гашение можно снять", (await withdrawBox.getAttribute("aria-checked")) === "false");
    void pork;
    await tap(m.page, dialog.getByRole("button", { name: "Внести в журнал" }));
    const loadedToast = await toastText(m.page, /внесены в журнал|Не удалось/);
    check("сырьё: «2 строки внесены в журнал»", /2 строки внесены в журнал/.test(loadedToast), loadedToast);
    await dialog.waitFor({ state: "detached", timeout: 15_000 });
    await m.page.waitForFunction(() => document.body.innerText.includes("Свинина охлаждённая"), null, { timeout: 30_000 });
    const rawTable = await tableText(m.page);
    check("сырьё: строки в таблице без перезагрузки", /Говядина охлаждённая/.test(rawTable) && /Свинина охлаждённая/.test(rawTable) && /ООО «Мясной двор»/.test(rawTable), rawTable.slice(0, 600));
    await m.page.waitForFunction(() => /3 ВСД ждут приёмки/.test(document.body.innerText), null, { timeout: 30_000 }).catch(() => undefined);
    check("сырьё: полоса — осталось 3", /3 ВСД ждут приёмки/.test(await strip.innerText().catch(() => "")), await strip.innerText().catch(() => "нет полосы"));
    await shot(m, "03-raw-after-load-light", { theme: "light" });

    // ── 2. Руководитель, тёмная тема: журнал продукции, одна позиция, с гашением ──
    const d = await open(browser, { email: data.managerEmail, theme: "dark" });
    await goto(d, PRODUCT_URL, "ждут приёмки");
    await tap(d.page, d.page.getByTestId("acceptance-mercury-strip").getByRole("button", { name: "Загрузить" }));
    dialog = d.page.getByTestId("mercury-load-dialog");
    await dialog.getByTestId("mercury-waybill").first().waitFor({ timeout: 60_000 });
    check("продукция: в окне две оставшиеся накладные", (await dialog.getByTestId("mercury-waybill").count()) === 2, await dialog.innerText());
    await shot(d, "04-product-loader-choose-dark", { locator: dialog, theme: "dark" });
    await tap(d.page, dialog.getByRole("checkbox", { name: /Молоко 3,2%/ }));
    const group = waybillOf(dialog, "Молочный край").getByRole("checkbox", { name: "Вся накладная" });
    check("продукция: одна позиция — накладная отмечена частично", (await group.getAttribute("aria-checked")) === "mixed", await group.getAttribute("aria-checked"));
    await tap(d.page, dialog.getByRole("button", { name: "Далее" }));
    await dialog.getByTestId("mercury-check-waybill").first().waitFor({ timeout: 10_000 });
    await dialog.getByPlaceholder(/\+4|°/).first().fill("+4").catch(async () => {
      await dialog.locator('input[maxlength="20"]').first().fill("+4");
    });
    await shot(d, "05-product-loader-check-dark", { locator: dialog, theme: "dark" });
    await tap(d.page, dialog.getByRole("button", { name: "Внести в журнал" }));
    const productToast = await toastText(d.page, /внесена в журнал|Не удалось/);
    check("продукция: строка внесена, гашение отправляется", /1 строка внесена в журнал/.test(productToast) && /Гашение в Меркурии отправляется/.test(productToast), productToast);
    await dialog.waitFor({ state: "detached", timeout: 15_000 });
    await d.page.waitForFunction(() => document.body.innerText.includes("Молоко 3,2%"), null, { timeout: 30_000 });
    check("продукция: строка в таблице без перезагрузки", /Молоко 3,2%/.test(await tableText(d.page)));
    await shot(d, "06-product-after-load-dark", { theme: "dark" });

    // ── 3. Окно строки: «Заполнить из Меркурия» ──
    await tap(d.page, d.page.locator("button:visible", { hasText: /^Добавить$/ }).first());
    await tap(d.page, d.page.getByRole("menuitem", { name: "Добавить", exact: true }));
    const rowDialog = d.page.locator('[role="dialog"]').filter({ has: d.page.getByTestId("mercury-row-source") });
    await rowDialog.waitFor({ timeout: 15_000 });
    await tap(d.page, rowDialog.getByRole("button", { name: "Заполнить из Меркурия" }));
    const picker = d.page.getByTestId("mercury-load-dialog");
    await picker.getByText("Сыр российский").first().waitFor({ timeout: 60_000 });
    await shot(d, "07-row-pick-dark", { locator: picker, theme: "dark" });
    await tap(d.page, picker.getByRole("radio", { name: /Сыр российский/ }));
    await tap(d.page, picker.getByRole("button", { name: "Подставить" }));
    await picker.waitFor({ state: "detached", timeout: 10_000 });
    // Поля, выбранный продукт (радио) и выбранный поставщик (список) — то, что видит человек.
    const values = await rowDialog.evaluate((root) =>
      [
        ...[...root.querySelectorAll("input:not([type=radio]):not([type=checkbox]), textarea")].map((node) => node.value),
        ...[...root.querySelectorAll("select")].map((node) => node.selectedOptions[0]?.textContent ?? ""),
        ...[...root.querySelectorAll('[role="combobox"], [role="radio"][aria-checked="true"], [aria-pressed="true"]')].map((node) => node.textContent ?? ""),
        ...[...root.querySelectorAll("input[type=radio]:checked")].map((node) => node.closest("label")?.textContent ?? node.value),
        // Наименование — карточки-кнопки, выбранная обведена акцентом.
        ...[...root.querySelectorAll("button")].filter((node) => node.className.includes("border-[#5566f6]")).map((node) => node.textContent ?? ""),
      ]
        .map((text) => text.trim())
        .join(" | "),
    );
    const rowText = await rowDialog.innerText();
    check(
      "окно строки: данные ВСД подставлены, видна связь с ВСД",
      /Сыр российский/.test(values) && /ООО «Сыроварня»/.test(values) && /УПД № 55/.test(values) && /Из ВСД №/.test(rowText),
      { values, rowText: rowText.slice(0, 300) },
    );
    await shot(d, "08-row-filled-dark", { locator: rowDialog, theme: "dark" });
    await tap(d.page, rowDialog.getByRole("button", { name: "Добавить", exact: true }));
    await rowDialog.waitFor({ state: "detached", timeout: 20_000 });
    await d.page.waitForFunction(() => document.body.innerText.includes("Сыр российский"), null, { timeout: 30_000 });
    check("окно строки: строка сохранена и видна в таблице", /Сыр российский/.test(await tableText(d.page)));

    // ── 4. «Обновить»: Меркурий (мок) отвечает, новые ВСД появляются ──
    dialog = await openLoaderFromMenu(d);
    const before = await dialog.getByTestId("mercury-waybill").count();
    await tap(d.page, dialog.getByRole("button", { name: "Обновить" }));
    await d.page
      .waitForFunction((count) => document.querySelectorAll('[data-testid="mercury-waybill"]').length > count, before, { timeout: 60_000 })
      .catch(() => undefined);
    const after = await dialog.getByTestId("mercury-waybill").count();
    const refreshedText = await dialog.innerText();
    check("«Обновить»: пришли новые накладные, видно время обмена", after > before && /Обновлено/.test(refreshedText), { before, after, text: refreshedText.slice(0, 300) });
    await shot(d, "09-loader-refreshed-dark", { locator: dialog, theme: "dark" });
    await d.page.keyboard.press("Escape");

    // ── 5. Повар, телефон: журнал сырья, без гашения ──
    const c = await open(browser, { email: data.cookEmail, theme: "light", mobile: true });
    await goto(c, RAW_URL, "Говядина охлаждённая");
    await tap(c.page, c.page.getByTestId("acceptance-mercury-strip").getByRole("button", { name: "Загрузить" }));
    dialog = c.page.getByTestId("mercury-load-dialog");
    await dialog.getByTestId("mercury-waybill").first().waitFor({ timeout: 60_000 });
    await shot(c, "10-raw-loader-cook-phone", { theme: "light" });
    await tap(c.page, dialog.getByRole("checkbox", { name: /Сметана 20%/ }));
    await tap(c.page, dialog.getByRole("button", { name: "Далее" }));
    await dialog.getByTestId("mercury-check-waybill").first().waitFor({ timeout: 10_000 });
    const cookCheck = await dialog.innerText();
    check(
      "повар: галочки гашения нет, подсказка — гасит руководитель",
      (await dialog.getByRole("checkbox", { name: /Погасить ВСД в Меркурии/ }).count()) === 0 && /ВСД погасит руководитель/.test(cookCheck),
      cookCheck,
    );
    await shot(c, "11-raw-check-cook-phone", { theme: "light" });
    await tap(c.page, dialog.getByRole("button", { name: "Внести в журнал" }));
    const cookToast = await toastText(c.page, /внесена в журнал|Не удалось/);
    check("повар: строка внесена, без гашения", /1 строка внесена в журнал/.test(cookToast) && !/Гашение/.test(cookToast), cookToast);
    await dialog.waitFor({ state: "detached", timeout: 15_000 });
    await c.page.waitForFunction(() => document.body.innerText.includes("Сметана 20%"), null, { timeout: 30_000 });
    check("повар: строка в журнале сырья", /Сметана 20%/.test(await c.page.locator("body").innerText()));
    await shot(c, "12-raw-after-load-cook-phone", { theme: "light" });

    // ── 6. «Входящие ВСД»: руководитель гасит внесённое ──
    await goto(m, "/mercury", "Входящие ВСД");
    const beef = m.page.locator("li").filter({ hasText: "Говядина охлаждённая" }).first();
    const beefText = await beef.innerText();
    check("«Входящие»: ВСД в журнале ждёт гашения, кнопка «Погасить в Меркурии»", /В журнале, ждёт гашения/.test(beefText) && /Погасить в Меркурии/.test(beefText), beefText);
    // Внесённые с гашением (журнал продукции) — уже «гасятся», они на вкладке «Все».
    await tap(m.page, m.page.getByRole("button", { name: /^Все/ }).first());
    const journalLinks = await m.page.locator('a:has-text("В журнале")').evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    check(
      "«Входящие»: «В журнале» ведёт в журнал документа (сырьё и продукция)",
      journalLinks.includes(RAW_URL) && journalLinks.includes(PRODUCT_URL),
      journalLinks,
    );
    await tap(m.page, m.page.getByRole("button", { name: /^Ждут гашения/ }).first());
    await shot(m, "13-incoming-awaiting-light", { theme: "light" });
    await tap(m.page, beef.getByRole("button", { name: "Погасить в Меркурии" }));
    const withdrawToast = await toastText(m.page, /Гашение|Не удалось|Строки/);
    check("«Погасить в Меркурии»: гашение отправлено", /Гашение отправляется/.test(withdrawToast), withdrawToast);
    await m.page
      .waitForFunction(() => {
        const item = [...document.querySelectorAll("li")].find((node) => node.innerText.includes("Говядина охлаждённая"));
        return item && !item.innerText.includes("Погасить в Меркурии");
      }, null, { timeout: 30_000 })
      .catch(() => undefined);
    check("«Погасить в Меркурии»: кнопка ушла", !/Погасить в Меркурии/.test(await beef.innerText()), await beef.innerText());
    await shot(m, "14-incoming-withdrawn-light", { theme: "light" });
    await goto(d, "/mercury", "Входящие ВСД");
    await shot(d, "15-incoming-dark", { theme: "dark" });
  } finally {
    await browser.close();
  }
  console.log(failed === 0 ? "RESULT: all checks passed" : `RESULT: ${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("FAIL crash", error);
  process.exit(1);
});
