/**
 * Browser pass for «Конструктор проще» against a local database (spec AC1–AC7).
 *
 * Run from the repository root with the server on :3000 and the demo organization seeded:
 *   node .agent/tasks/own-journals-builder-2026-12-08/raw/browser-pass.cjs
 *
 * Writes screenshots next to this file and the list of checks to browser-pass.json.
 * For the lock checks the account is put on the free tariff, for the language check the owner's
 * interface language is switched to English; both are restored at the end. Journals created by
 * the run are deleted.
 */
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { Client } = require("pg");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const RAW = __dirname;
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/haccp_online?sslmode=disable";
const PASSWORD = "admin1234";
const ADMIN = "admin@haccp.local";
const COOK = "hotcook1@haccp.local";
const STAMP = Date.now().toString(36);

const checks = [];
function check(id, ok, detail = "") {
  checks.push({ id, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${id}${detail ? ` — ${detail}` : ""}`);
}
// A picture taken right after a click catches a control halfway through its 150 ms colour change.
const shot = async (page, name, options = {}) => {
  await page.waitForTimeout(350);
  return page.screenshot({ path: path.join(RAW, name), ...options });
};
const quiet = (page) => page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
async function go(page, url) {
  await page.goto(url, { waitUntil: "load" });
  await quiet(page);
}
const flat = (text) => String(text).replace(/\s+/g, " ").trim();

async function login(page, email) {
  await go(page, `${BASE}/login`);
  // Hydration of the form can wipe a value typed too early: type until both fields keep it.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.fill("#email", email);
    await page.fill("#password", PASSWORD);
    await page.waitForTimeout(400);
    if ((await page.inputValue("#email")) === email && (await page.inputValue("#password")) === PASSWORD) break;
  }
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60000 }), page.click('button[type="submit"]')]);
  // A demo account that has not accepted the current offer is asked once.
  const terms = page.getByRole("button", { name: /Принять и продолжить|Accept and continue/ });
  if (await terms.isVisible({ timeout: 8000 }).catch(() => false)) {
    await page.getByRole("checkbox").first().click();
    await terms.click();
    await terms.waitFor({ state: "detached", timeout: 20000 });
  }
}

const apiOf = (page) => {
  const api = (url, init) =>
    page.evaluate(
      async ([target, options]) => {
        const response = await fetch(target, options);
        return { status: response.status, body: await response.json().catch(() => null) };
      },
      [url, init ?? {}],
    );
  const post = (url, body, method = "POST") => api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { api, post };
};

/** Helpers of the constructor on one page. */
const builderOf = (page) => {
  const root = page.locator("[data-own-journal-builder]");
  const id = () => root.getAttribute("data-own-journal-builder");
  /** Waits until the constructor has saved everything it holds. */
  const saved = async () => {
    await page.waitForTimeout(150);
    await page.waitForFunction(() => document.querySelector("[data-own-journal-builder]")?.getAttribute("data-save-status") === "saved", null, { timeout: 30000 });
  };
  const scoring = () => page.locator("[data-own-builder-scoring]").getAttribute("aria-checked");
  const canUndo = async () => !(await page.locator("[data-own-builder-undo]").isDisabled());
  const canRedo = async () => !(await page.locator("[data-own-builder-redo]").isDisabled());
  /** Titles of the sheet's columns (or criteria rows in «По дням»), left to right. */
  const columns = () => page.locator("[data-own-builder-sheet] [data-own-sheet-column]").evaluateAll((nodes) => nodes.map((node) => node.textContent.replace(/\s+/g, " ").trim()));
  const columnIds = () => page.locator("[data-own-builder-sheet] [data-own-sheet-column]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-sheet-column")));
  const head = (questionId) => page.locator(`[data-own-builder-sheet] [data-own-sheet-column="${questionId}"]`);
  const rename = () => page.locator("[data-own-sheet-rename]");
  /** The sheet's header cells: fixed columns included. */
  const sheetHead = async () => flat(await page.locator("[data-own-builder-sheet] [data-own-sheet-table]").innerText());
  const structure = async () => flat(await page.locator("[data-own-builder-structure]").innerText());
  const palette = async () => flat(await page.locator("[data-own-builder-palette]").innerText());
  /** Ctrl+Z the way a keyboard sends it; `key` is what a Russian layout reports for the same key. */
  const keys = (init) => page.evaluate((options) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options })), init);
  /** Chooses a type in the «+» menu of the sheet. */
  const add = async (typeTitle) => {
    await page.locator("[data-own-sheet-add]").click();
    const item = page.getByRole("menuitem", { name: typeTitle, exact: true });
    await item.waitFor({ timeout: 10000 });
    await item.click();
    await rename().waitFor({ timeout: 10000 });
  };
  return { root, id, saved, scoring, canUndo, canRedo, columns, columnIds, head, rename, sheetHead, structure, palette, keys, add };
};

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  const org = (await db.query(`select o.id, o."subscriptionPlan", o."subscriptionEnd", o."trialEndsAt", o."createdAt", o."disabledJournalCodes" as codes from "User" u join "Organization" o on o.id = u."organizationId" where u.email = $1`, [ADMIN])).rows[0];
  if (!org) throw new Error("demo organization is not seeded");
  const people = Object.fromEntries((await db.query(`select id, email, name, locale from "User" where email = any($1)`, [[ADMIN, COOK]])).rows.map((row) => [row.email, row]));
  const trial = (await db.query(`select value from "PlatformSetting" where key = 'billing.trial'`)).rows[0];
  let parked = [];

  const dropJournals = async () => {
    const ids = `select id from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`;
    await db.query(`delete from "ChecklistInspection" where "templateId" in (${ids})`, [org.id]);
    await db.query(`delete from "ChecklistAssignment" where "templateId" in (${ids})`, [org.id]);
    await db.query(`delete from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`, [org.id]);
  };
  const restore = async () => {
    for (const person of Object.values(people)) await db.query(`update "User" set locale = $2 where id = $1`, [person.id, person.locale]);
    await db.query(`update "Organization" set "disabledJournalCodes" = $2::jsonb where id = $1`, [org.id, JSON.stringify(org.codes)]);
    if (parked.length) await db.query(`update "User" set "isActive" = true where id = any($1)`, [parked]);
    await db.query(`update "Organization" set "subscriptionPlan" = $2, "subscriptionEnd" = $3, "trialEndsAt" = $4, "createdAt" = $5 where id = $1`, [org.id, org.subscriptionPlan, org.subscriptionEnd, org.trialEndsAt, org.createdAt]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [trial.value]);
  };
  const journal = async (id) => (await db.query(`select id, title, definition, sheet, archived, version from "ChecklistTemplate" where id = $1`, [id])).rows[0];
  const questions = (definition) => definition.sections.flatMap((section) => section.categories.flatMap((category) => category.questions));
  const audit = async (action, id) => (await db.query(`select details, "userName" from "AuditLog" where action = $1 and "entityId" = $2 order by "createdAt" desc limit 1`, [action, id])).rows[0];
  const recordCount = async (id) => Number((await db.query(`select count(*) from "ChecklistInspection" where "templateId" = $1 and status = 'completed'`, [id])).rows[0].count);

  await dropJournals();

  const executablePath = process.env.PW_CHROMIUM || (fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
  const browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" });
  const page = await context.newPage();
  const consoleErrors = [];
  const watch = (target, who) => {
    const where = () => {
      try {
        return new URL(target.url()).pathname;
      } catch {
        return "?";
      }
    };
    target.on("pageerror", (error) => consoleErrors.push(`${who} ${where()}: ${String(error)}`));
    target.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`${who} ${where()}: ${message.text()}`);
    });
  };
  watch(page, "owner");
  const useTheme = async (target, theme) => {
    await target.evaluate((value) => {
      window.localStorage.setItem("wesetup-app-theme", value);
      window.localStorage.setItem("wesetup-theme-mode", value);
      window.localStorage.setItem("wesetup-theme-auto-schedule", "0");
      document.cookie = `wesetup-theme=${value}; Path=/; Max-Age=86400; SameSite=Lax`;
    }, theme);
  };

  try {
    await login(page, ADMIN);
    const { api, post } = apiOf(page);
    const builder = builderOf(page);
    const openWizard = async (target = page) => {
      await go(target, `${BASE}/journals/own`);
      await target.locator("[data-own-journal-create]").first().click();
      await target.waitForSelector('[data-own-journal-wizard="start"]');
    };
    const toBuilder = async (target = page) => {
      await target.waitForURL(/\/journals\/own\/[^/]+\/edit/, { timeout: 60000 });
      await target.waitForSelector("[data-own-journal-builder]", { timeout: 60000 });
      await quiet(target);
    };

    // ---------------------------------------------------------------- AC2: готовые шаблоны в мастере
    await openWizard();
    const presetNames = await page.locator("[data-own-journal-preset]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-journal-preset")));
    check("wizard.presets-offered", presetNames.join(",") === "fridge,cleaning,receiving", presetNames.join(","));
    const presetText = flat(await page.locator("[data-own-journal-presets]").innerText());
    check("wizard.presets-named", ["Температура холодильников", "Уборка", "Приёмка"].every((name) => presetText.includes(name)), presetText.slice(0, 200));
    await shot(page, "01-wizard-presets.png");

    await page.locator('[data-own-journal-preset="fridge"]').click();
    await page.waitForSelector('[data-own-journal-wizard="details"]');
    const fridgeStep = {
      title: await page.locator("[data-own-journal-name]").inputValue(),
      form: await page.locator('[data-own-journal-form][aria-checked="true"]').getAttribute("data-own-journal-form"),
      frequency: await page.getByPlaceholder("Например: каждую смену").inputValue(),
    };
    check("wizard.preset-fills-details", fridgeStep.title === "Журнал температуры холодильников" && fridgeStep.form === "rows" && fridgeStep.frequency === "2 раза в день", JSON.stringify(fridgeStep));
    await shot(page, "02-wizard-preset-details.png");
    await page.locator("[data-own-journal-submit]").click();
    await toBuilder();
    const fridgeId = await builder.id();
    const fridge = await journal(fridgeId);
    const fridgeQuestions = questions(fridge.definition);
    const temp = fridgeQuestions.find((question) => question.type === "number");
    check(
      "preset.fridge-structure",
      fridge.definition.sections.length === 1 && fridge.definition.sections[0].title === "Холодильное оборудование" && fridgeQuestions.map((question) => `${question.type}:${question.title}`).join("|") === "text:Холодильник или камера|number:Температура|yes_no:Дверь закрыта плотно",
      fridgeQuestions.map((question) => `${question.type}:${question.title}`).join("|"),
    );
    check("preset.fridge-norm", temp?.unit === "°C" && temp?.violation?.operator === "not_between" && temp.violation.value === 2 && temp.violation.upper === 6, JSON.stringify(temp?.violation ?? null));
    check("preset.fridge-comment-outside-norm", (temp?.logic ?? []).some((rule) => rule.actions.comment === true), JSON.stringify(temp?.logic ?? null));
    check("preset.scoring-off", fridge.sheet.scoring === false && (await builder.scoring()) === "false", JSON.stringify(fridge.sheet));
    check("preset.sheet-columns", (await builder.columns()).join("|") === "Холодильник или камера|Температура, °C|Дверь закрыта плотно", (await builder.columns()).join("|"));
    await shot(page, "03-builder-preset-fridge.png");

    // «Уборка» — лист по дням, «Приёмка» — строками с выбором решения.
    for (const [key, form, count] of [
      ["cleaning", "days", 4],
      ["receiving", "rows", 7],
    ]) {
      await openWizard();
      await page.locator(`[data-own-journal-preset="${key}"]`).click();
      await page.waitForSelector('[data-own-journal-wizard="details"]');
      await page.locator("[data-own-journal-submit]").click();
      await toBuilder();
      const made = await journal(await builder.id());
      check(`preset.${key}`, made.sheet.form === form && made.sheet.scoring === false && questions(made.definition).length === count, `${made.title}: ${made.sheet.form}, ${questions(made.definition).length}`);
    }

    // ---------------------------------------------------------------- AC1: оценка выключена по умолчанию
    await openWizard();
    await page.locator('[data-own-journal-start="blank"]').click();
    await page.waitForSelector('[data-own-journal-wizard="details"]');
    await page.locator("[data-own-journal-name]").fill(`Обход цеха ${STAMP}`);
    await page.locator("[data-own-journal-submit]").click();
    await toBuilder();
    const blankId = await builder.id();
    const blank = await journal(blankId);
    const firstId = questions(blank.definition)[0].id;
    check("scoring.blank-off", blank.sheet.scoring === false && (await builder.scoring()) === "false", JSON.stringify(blank.sheet));
    await page.locator(`[data-own-criterion="${firstId}"] [data-own-criterion-open]`).click();
    await page.waitForSelector("[data-own-criterion-editor]");
    const offState = {
      weightField: await page.locator("[data-own-criterion-weight]").count(),
      rowWeight: /вес \d/.test(await builder.structure()),
      total: (await builder.sheetHead()).includes("Итог, %"),
      palette: await builder.palette(),
    };
    check("scoring.off-no-weight", offState.weightField === 0 && !offState.rowWeight, JSON.stringify({ weightField: offState.weightField, rowWeight: offState.rowWeight }));
    check("scoring.off-no-total", !offState.total);
    check("scoring.off-palette-groups", offState.palette.includes("ОТВЕТЫ") || /Ответы/i.test(offState.palette) ? !/С оценкой|Без оценки/i.test(offState.palette) : false, offState.palette.slice(0, 160));
    // Дополнительные настройки движка: без баллов ответов.
    await page.locator("[data-own-criterion-editor] details > summary").click();
    const advancedOff = await page.locator("[data-own-criterion-editor] details input[type=number]").count();
    check("scoring.off-no-answer-points", advancedOff === 0, `number inputs: ${advancedOff}`);
    await shot(page, "04-builder-scoring-off.png");

    await page.locator("[data-own-builder-scoring]").click();
    await page.waitForSelector("[data-own-criterion-weight]");
    const onState = {
      rowWeight: /вес 1/.test(await builder.structure()),
      total: (await builder.sheetHead()).includes("Итог, %"),
      palette: await builder.palette(),
      points: await page.locator("[data-own-criterion-editor] details input[type=number]").count(),
    };
    check("scoring.on-weight-and-total", onState.rowWeight && onState.total && /С оценкой/i.test(onState.palette) && onState.points === 3, JSON.stringify({ ...onState, palette: onState.palette.slice(0, 60) }));
    await builder.saved();
    check("scoring.on-saved", (await journal(blankId)).sheet.scoring === true, JSON.stringify((await journal(blankId)).sheet));
    await shot(page, "05-builder-scoring-on.png");

    // ---------------------------------------------------------------- AC4: отмена и возврат
    check("history.buttons-after-change", (await builder.canUndo()) && !(await builder.canRedo()));
    await page.locator("[data-own-builder-structure]").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelector("[data-own-builder-scoring]")?.getAttribute("aria-checked") === "false");
    check("history.ctrl-z-undoes", (await builder.scoring()) === "false" && !(await builder.canUndo()) && (await builder.canRedo()));
    await builder.saved();
    check("history.undo-is-saved", (await journal(blankId)).sheet.scoring === false, JSON.stringify((await journal(blankId)).sheet));
    await page.keyboard.press("Control+Shift+z");
    await page.waitForFunction(() => document.querySelector("[data-own-builder-scoring]")?.getAttribute("aria-checked") === "true");
    check("history.ctrl-shift-z-redoes", (await builder.scoring()) === "true" && (await builder.canUndo()) && !(await builder.canRedo()));
    // Русская раскладка: та же клавиша приходит как «я».
    await builder.keys({ key: "я", code: "KeyZ", ctrlKey: true });
    await page.waitForFunction(() => document.querySelector("[data-own-builder-scoring]")?.getAttribute("aria-checked") === "false");
    check("history.russian-layout", (await builder.scoring()) === "false");
    await page.keyboard.press("Control+y");
    await page.waitForFunction(() => document.querySelector("[data-own-builder-scoring]")?.getAttribute("aria-checked") === "true");
    check("history.ctrl-y-redoes", (await builder.scoring()) === "true");
    await builder.keys({ key: "z", code: "KeyZ", metaKey: true });
    await page.waitForFunction(() => document.querySelector("[data-own-builder-scoring]")?.getAttribute("aria-checked") === "false");
    check("history.cmd-z-undoes", (await builder.scoring()) === "false");
    await page.locator("[data-own-builder-redo]").click();
    check("history.redo-button", (await builder.scoring()) === "true");
    await page.locator("[data-own-builder-undo]").click();
    check("history.undo-button", (await builder.scoring()) === "false" && !(await builder.canUndo()));

    // Набор в одном поле без паузы — один шаг; после паузы — новый.
    const titleField = page.locator("[data-own-builder-title]");
    await titleField.click();
    await page.keyboard.press("End");
    await page.keyboard.type(", склад", { delay: 40 });
    await page.waitForTimeout(1300);
    await page.keyboard.type(" №2", { delay: 40 });
    check("history.typing-typed", (await titleField.inputValue()) === `Обход цеха ${STAMP}, склад №2`, await titleField.inputValue());
    await page.keyboard.press("Control+z");
    check("history.typing-step-after-pause", (await titleField.inputValue()) === `Обход цеха ${STAMP}, склад`, await titleField.inputValue());
    await page.keyboard.press("Control+z");
    check("history.typing-one-step", (await titleField.inputValue()) === `Обход цеха ${STAMP}` && !(await builder.canUndo()), await titleField.inputValue());
    await page.keyboard.press("Control+Shift+z");
    await page.keyboard.press("Control+Shift+z");
    check("history.typing-redo", (await titleField.inputValue()) === `Обход цеха ${STAMP}, склад №2` && !(await builder.canRedo()), await titleField.inputValue());
    // Новая правка после отмены убирает шаги «вернуть».
    await page.keyboard.press("Control+z");
    check("history.redo-available", await builder.canRedo());
    await page.locator('[data-own-builder-form="days"]').click();
    check("history.new-change-drops-redo", !(await builder.canRedo()) && (await builder.canUndo()));
    await page.locator("[data-own-builder-undo]").click();
    check("history.form-undone", (await page.locator('[data-own-builder-form="rows"]').getAttribute("aria-checked")) === "true");
    await builder.saved();
    const afterTyping = await journal(blankId);
    check("history.state-saved", afterTyping.title === `Обход цеха ${STAMP}, склад` && afterTyping.sheet.form === "rows", `${afterTyping.title} / ${afterTyping.sheet.form}`);

    // ---------------------------------------------------------------- AC3: графы на листе
    // Нажатие выбирает графу, второе — открывает название.
    await page.locator(`[data-own-criterion="${firstId}"] [data-own-criterion-open]`).click();
    await page.waitForFunction(() => !document.querySelector("[data-own-criterion-editor]"));
    await builder.head(firstId).locator("button").click();
    await page.waitForSelector("[data-own-criterion-editor]");
    check("sheet.click-selects", (await builder.rename().count()) === 0 && (await builder.head(firstId).getAttribute("data-selected")) === "true");
    await builder.head(firstId).locator("button").click();
    await builder.rename().waitFor();
    check("sheet.second-click-renames", (await builder.rename().inputValue()) === "Новый критерий" && (await page.evaluate(() => document.activeElement?.hasAttribute("data-own-sheet-rename"))));
    await shot(page, "06-sheet-rename.png");
    await page.keyboard.type("Полы чистые");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("sheet.enter-saves-title", (await builder.columns())[0] === "Полы чистые" && (await builder.structure()).includes("Полы чистые"), (await builder.columns()).join("|"));
    // Esc отменяет, пустое название не сохраняется.
    await builder.head(firstId).locator("button").click();
    await builder.rename().waitFor();
    await page.keyboard.type("Черновик");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("sheet.esc-cancels", (await builder.columns())[0] === "Полы чистые" && (await page.locator("[data-own-journal-builder]").count()) === 1, (await builder.columns()).join("|"));
    await builder.head(firstId).locator("button").click();
    await builder.rename().waitFor();
    await builder.rename().fill("   ");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("sheet.empty-not-saved", (await builder.columns())[0] === "Полы чистые", (await builder.columns()).join("|"));
    // Уход из поля сохраняет.
    await builder.head(firstId).locator("button").click();
    await builder.rename().waitFor();
    await page.keyboard.type("Полы вымыты");
    await page.locator("[data-own-builder-palette] h2").click();
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("sheet.blur-saves-title", (await builder.columns())[0] === "Полы вымыты", (await builder.columns()).join("|"));

    // «+» после последней графы: список типов, новая графа в конце, название открыто.
    await page.locator("[data-own-sheet-add]").click();
    await page.getByRole("menuitem", { name: "Число", exact: true }).waitFor();
    const menu = await page.getByRole("menuitem").allInnerTexts();
    check("sheet.add-menu-types", menu.map(flat).join("|") === "Да / Нет|Шкала|Один из списка|Несколько из списка|Число|Отметка|Дата и время|Фото|Текст|Подпись", menu.map(flat).join("|"));
    await shot(page, "07-sheet-add-menu.png");
    await page.getByRole("menuitem", { name: "Число", exact: true }).click();
    await builder.rename().waitFor();
    // Меню закрылось и вернуло бы фокус своей кнопке: поле названия его удерживает.
    await page.waitForTimeout(700);
    const addFocus = await page.evaluate(() => document.activeElement?.hasAttribute("data-own-sheet-rename") ?? false);
    check("sheet.add-opens-title", addFocus && (await builder.rename().inputValue()) === "Новый критерий" && (await builder.columns()).length === 2);
    await page.keyboard.type("Температура в цехе");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    const addedId = (await builder.columnIds())[1];
    check("sheet.add-named-and-selected", (await builder.columns()).join("|") === "Полы вымыты|Температура в цехе" && (await builder.head(addedId).getAttribute("data-selected")) === "true" && (await page.locator(`[data-own-criterion="${addedId}"] [data-own-criterion-editor]`).count()) === 1, (await builder.columns()).join("|"));
    await builder.saved();
    const withColumn = questions((await journal(blankId)).definition);
    check("sheet.add-saved", withColumn.length === 2 && withColumn[1].type === "number" && withColumn[1].title === "Температура в цехе" && withColumn[0].title === "Полы вымыты", withColumn.map((question) => `${question.type}:${question.title}`).join("|"));
    await shot(page, "08-sheet-column-added.png");
    // Двойное нажатие на невыбранную графу сразу открывает название.
    await builder.head(firstId).locator("button").dblclick();
    await builder.rename().waitFor();
    check("sheet.double-click-renames", (await builder.rename().getAttribute("data-own-sheet-rename")) === firstId && (await builder.rename().inputValue()) === "Полы вымыты");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));

    // Отмена добавления: выбранного критерия больше нет — редактор закрыт, ошибок нет.
    await builder.head(addedId).locator("button").click();
    await page.waitForSelector(`[data-own-criterion="${addedId}"] [data-own-criterion-editor]`);
    await page.locator("[data-own-builder-palette] h2").click();
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelectorAll("[data-own-builder-sheet] [data-own-sheet-column]").length === 1);
    check("history.undo-add-deselects", (await page.locator("[data-own-criterion-editor]").count()) === 0 && (await builder.columns()).join("|") === "Полы вымыты", (await builder.columns()).join("|"));
    await page.keyboard.press("Control+Shift+z");
    await page.keyboard.press("Control+Shift+z");
    await page.waitForFunction(() => document.querySelectorAll("[data-own-builder-sheet] [data-own-sheet-column]").length === 2);
    check("history.redo-add", (await builder.columns()).join("|") === "Полы вымыты|Температура в цехе", (await builder.columns()).join("|"));
    // Удаление критерия отменяется клавишей.
    await builder.head(addedId).locator("button").click();
    await page.locator("[data-own-criterion-remove]").click();
    await page.waitForFunction(() => document.querySelectorAll("[data-own-builder-sheet] [data-own-sheet-column]").length === 1);
    await page.locator("[data-own-builder-palette] h2").click();
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelectorAll("[data-own-builder-sheet] [data-own-sheet-column]").length === 2);
    check("history.undo-remove", (await builder.columns()).join("|") === "Полы вымыты|Температура в цехе", (await builder.columns()).join("|"));
    // Свой Ctrl+Z у поля названия графы: история конструктора его не трогает.
    await builder.head(firstId).locator("button").dblclick();
    await builder.rename().waitFor();
    await page.keyboard.type("Набрано");
    await page.keyboard.press("Control+z");
    check("history.rename-field-keeps-own-undo", (await builder.rename().count()) === 1 && (await builder.columns()).length === 2);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));

    // «По дням»: «Добавить критерий» под последним критерием.
    await page.locator('[data-own-builder-form="days"]').click();
    await page.waitForSelector('[data-own-builder-sheet] [data-own-sheet-table="days"]');
    const addRow = flat(await page.locator("[data-own-builder-sheet] [data-own-sheet-add]").innerText());
    const addPlace = await page.locator("[data-own-builder-sheet] [data-own-sheet-table] tbody tr").evaluateAll((rows) => rows.map((row) => (row.hasAttribute("data-own-sheet-add-cell") ? "+" : row.hasAttribute("data-own-sheet-row") ? "c" : "x")).join(""));
    check("days.add-under-last-criterion", addRow === "Добавить критерий" && addPlace.startsWith("cc+"), `${addRow} / ${addPlace}`);
    await builder.add("Отметка");
    await page.keyboard.type("Мусор вынесен");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("days.add-criterion", (await builder.columns()).join("|") === "Полы вымыты|Температура в цехе|Мусор вынесен", (await builder.columns()).join("|"));
    await page.locator("[data-own-builder-sheet] [data-own-sheet-column]").nth(2).locator("button").click();
    await builder.rename().waitFor();
    await shot(page, "09-days-rename.png");
    await page.keyboard.press("Escape");
    await builder.saved();
    const daysSaved = await journal(blankId);
    check("days.saved", daysSaved.sheet.form === "days" && questions(daysSaved.definition).length === 3, `${daysSaved.sheet.form} ${questions(daysSaved.definition).length}`);
    check("history.console-quiet", consoleErrors.filter((line) => /edit:/.test(line) && !/script tag|favicon/.test(line)).length === 0, consoleErrors.slice(0, 3).join(" | "));

    // Тёмная тема конструктора.
    await useTheme(page, "dark");
    await go(page, `${BASE}/journals/own/${blankId}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    await page.locator("[data-own-builder-sheet] [data-own-sheet-column]").first().locator("button").dblclick();
    await builder.rename().waitFor();
    await shot(page, "10-builder-dark.png");
    await page.keyboard.press("Escape");
    await useTheme(page, "light");

    // Быстрый набор сразу после выбора типа: ни одна буква не теряется, сколько бы раз ни добавляли.
    // Кириллицу Playwright вставляет без нажатий клавиш, латиницу — настоящими нажатиями: проверяем оба пути.
    const rapid = await post("/api/journals/own", { title: `Быстрый набор ${STAMP}`, sheet: { form: "rows", frequency: "", buildingIds: [], scoring: false }, start: { mode: "blank", sectionTitle: "Раздел", questionTitle: "Первая" } });
    await go(page, `${BASE}/journals/own/${rapid.body.id}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    const rapidTitles = ["Мусор вынесен", "Clean floor", "Температура", "Door closed", "Журнал сдан", "Filter ok", "Приёмка", "Scale checked"];
    for (const [index, title] of rapidTitles.entries()) {
      // Прошлое меню ещё 130 мс гаснет; нажать «+» в это время человек не успевает, скрипт — успевает.
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'));
      await page.locator("[data-own-sheet-add]").click();
      const item = page.getByRole("menuitem", { name: index % 2 ? "Число" : "Отметка", exact: true });
      await item.waitFor({ timeout: 10000 });
      await item.click();
      // Без ожидания: печатаем, как только поле появилось в разметке.
      await page.waitForSelector("[data-own-sheet-rename]", { state: "attached" });
      await page.keyboard.type(title, { delay: index % 3 === 0 ? 0 : 35 });
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    }
    const rapidGot = (await builder.columns()).join("|");
    check("sheet.rapid-typing-keeps-every-letter", rapidGot === ["Первая", ...rapidTitles].join("|"), rapidGot);
    await builder.saved();
    const rapidSaved = questions((await journal(rapid.body.id)).definition).map((question) => question.title).join("|");
    check("sheet.rapid-typing-saved", rapidSaved === ["Первая", ...rapidTitles].join("|"), rapidSaved);
    await db.query(`delete from "ChecklistTemplate" where id = $1`, [rapid.body.id]);

    // Журнал из чек-листа: оценка включена — у чек-листа есть веса и итог.
    const checklistMade = await post("/api/checklists/templates", {
      title: `Чек-лист для журнала ${STAMP}`,
      definition: { description: "", sections: [{ id: "s1", title: "Зал", categories: [{ id: "c1", title: "Зал", questions: [{ id: "q1", title: "Столы чистые", type: "yes_no", weight: 2, required: true, active: true, options: [] }] }] }] },
    });
    const sourceId = checklistMade.body?.id ?? checklistMade.body?.template?.id;
    await go(page, `${BASE}/checklists/templates`);
    await page.locator("[data-org-template] [data-own-journal-create]").first().click();
    await page.waitForSelector('[data-own-journal-wizard="details"]');
    await page.locator("[data-own-journal-submit]").click();
    await toBuilder();
    const fromChecklist = await journal(await builder.id());
    check("scoring.from-checklist-on", fromChecklist.sheet.scoring === true && (await builder.scoring()) === "true" && /Итог, %/.test(await builder.sheetHead()), `${JSON.stringify(fromChecklist.sheet)} ${await builder.scoring()}`);
    await db.query(`delete from "ChecklistTemplate" where id = any($1)`, [[fromChecklist.id, sourceId].filter(Boolean)]);

    // ---------------------------------------------------------------- AC1: страница журнала и окно записи
    const scored = {
      description: "",
      sections: [
        {
          id: "s-main",
          title: "Зал",
          active: true,
          categories: [
            {
              id: "c-main",
              title: "Зал",
              active: true,
              questions: [
                { id: "q-clean", type: "yes_no", title: "Столы чистые", description: "", required: true, active: true, weight: 2, min: 0, max: 10, options: [] },
                { id: "q-light", type: "yes_no", title: "Свет работает", description: "", required: true, active: true, weight: 1, min: 0, max: 10, options: [] },
              ],
            },
          ],
        },
      ],
    };
    const made = await post("/api/journals/own", { title: `Зал ${STAMP}`, sheet: { form: "rows", frequency: "Каждую смену", scoring: false }, start: { mode: "definition", definition: scored } });
    const hallId = made.body?.id;
    check("page.journal-created", made.status === 201 && Boolean(hallId), `${made.status}`);
    const hallUrl = `${BASE}/journals/own/${hallId}`;
    await go(page, hallUrl);
    await page.waitForSelector("[data-own-journal-sheet]");
    const sheetText = async () => flat(await page.locator("[data-own-journal-sheet]").innerText());
    check("page.off-no-total-column", !(await sheetText()).includes("Итог, %"));
    await page.locator("[data-own-journal-fill-open]").click();
    await page.waitForSelector("[data-own-journal-fill]");
    const yes = page.locator("[data-own-journal-fill]").getByRole("button", { name: "Да", exact: true });
    await yes.first().waitFor({ timeout: 30000 });
    for (const item of await yes.all()) await item.click();
    await page.waitForTimeout(400);
    const summaryOff = flat(await page.locator("[data-own-journal-fill-summary]").innerText());
    check("page.off-no-total-in-dialog", !/Итог/.test(summaryOff), `«${summaryOff}»`);
    await shot(page, "11-fill-dialog-no-total.png");
    await page.locator("[data-own-journal-fill-save]").click();
    await page.waitForFunction(() => document.querySelectorAll("[data-own-sheet-row]").length === 1, null, { timeout: 30000 });
    check("page.off-record-without-total", !(await sheetText()).includes("Итог, %") && (await recordCount(hallId)) === 1);
    await shot(page, "12-journal-no-total.png");
    // Журнал, сохранённый до этой настройки (поля нет): оценка, как раньше.
    await db.query(`update "ChecklistTemplate" set sheet = sheet - 'scoring' where id = $1`, [hallId]);
    await go(page, hallUrl);
    await page.waitForSelector("[data-own-journal-sheet]");
    const legacyRow = flat(await page.locator("[data-own-sheet-row]").first().innerText());
    check("page.legacy-total-column", (await sheetText()).includes("Итог, %") && /\b100\b/.test(legacyRow), legacyRow);
    await go(page, `${hallUrl}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    check("builder.legacy-switch-on", (await builder.scoring()) === "true" && /вес 2/.test(await builder.structure()));

    // ---------------------------------------------------------------- AC5: копия
    await db.query(`update "ChecklistTemplate" set sheet = jsonb_set(sheet, '{scoring}', 'false') where id = $1`, [hallId]);
    await go(page, hallUrl);
    await page.waitForSelector("[data-own-journal-copy]");
    check("copy.button", (await page.locator("[data-own-journal-copy]").getAttribute("data-own-journal-copy")) === "open" && (await page.locator("[data-own-journal-copy]").getAttribute("title")) === "Сделать копию");
    await shot(page, "13-journal-copy-button.png");
    await page.locator("[data-own-journal-copy]").click();
    await toBuilder();
    const copyId = await builder.id();
    const source = await journal(hallId);
    const copy = await journal(copyId);
    check("copy.opens-constructor", copyId !== hallId && (await page.locator("[data-own-builder-title]").inputValue()) === `Зал ${STAMP} (копия)`, await page.locator("[data-own-builder-title]").inputValue());
    check("copy.same-structure-and-sheet", JSON.stringify(copy.definition) === JSON.stringify(source.definition) && JSON.stringify(copy.sheet) === JSON.stringify(source.sheet) && copy.sheet.scoring === false, JSON.stringify(copy.sheet));
    const copyExtras = { records: await recordCount(copyId), schedule: Number((await db.query(`select count(*) from "ChecklistAssignment" where "templateId" = $1`, [copyId])).rows[0].count) };
    check("copy.no-records-no-schedule", copyExtras.records === 0 && copyExtras.schedule === 0 && (await recordCount(hallId)) === 1, JSON.stringify(copyExtras));
    const copyAudit = await audit("own_journal.create", copyId);
    check("copy.audit", copyAudit?.details?.start === "journal" && copyAudit.details.sourceId === hallId, JSON.stringify(copyAudit?.details ?? null));
    await shot(page, "14-copy-in-constructor.png");
    const missing = await post("/api/journals/own", { title: "Копия", start: { mode: "journal", journalId: "nope" } });
    check("copy.unknown-source-404", missing.status === 404, `${missing.status}`);

    // ---------------------------------------------------------------- AC6: архив и возврат
    await go(page, `${BASE}/journals/own`);
    check("archive.hidden-when-empty", (await page.locator("[data-own-journals-archive]").count()) === 0);
    const archived = await api(`/api/journals/own/${hallId}`, { method: "DELETE" });
    check("archive.archived", archived.status === 200 && (await journal(hallId)).archived === true, `${archived.status}`);
    await go(page, `${BASE}/journals/own`);
    await page.waitForSelector("[data-own-journals-archive]");
    check("archive.section-for-manager", (await page.locator(`[data-own-journal-card="${hallId}"]`).count()) === 0 && flat(await page.locator("[data-own-journals-archive] summary").innerText()) === "Архив 1", flat(await page.locator("[data-own-journals-archive] summary").innerText()));
    await page.locator("[data-own-journals-archive] summary").click();
    // The content of a just-opened <details> has no text until the browser lays it out.
    await page.locator(`[data-own-journal-archived="${hallId}"]`).waitFor({ state: "visible" });
    const archivedRow = flat(await page.locator(`[data-own-journal-archived="${hallId}"]`).innerText());
    check("archive.row", archivedRow.includes(`Зал ${STAMP}`) && archivedRow.includes("записей: 1") && archivedRow.includes("Вернуть"), archivedRow);
    await shot(page, "15-list-archive.png");
    await useTheme(page, "dark");
    await go(page, `${BASE}/journals/own`);
    await page.locator("[data-own-journals-archive] summary").click();
    await shot(page, "16-list-archive-dark.png");
    await useTheme(page, "light");

    // Сотрудник без управления журналами архива не видит и вернуть журнал не может.
    const staff = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" });
    const cook = await staff.newPage();
    watch(cook, "cook");
    await login(cook, COOK);
    await go(cook, `${BASE}/journals/own`);
    const cookApi = apiOf(cook);
    const cookRestore = await cookApi.api(`/api/journals/own/${hallId}/restore`, { method: "POST" });
    check("archive.employee-sees-none", (await cook.locator("[data-own-journals-archive]").count()) === 0 && cookRestore.status === 403, `${cookRestore.status}`);
    await staff.close();

    await go(page, `${BASE}/journals/own`);
    await page.locator("[data-own-journals-archive] summary").click();
    await page.locator(`[data-own-journal-archived="${hallId}"] [data-own-journal-restore]`).click();
    await page.waitForSelector(`[data-own-journal-card="${hallId}"]`, { timeout: 30000 });
    const restored = await journal(hallId);
    check("archive.restore", restored.archived === false && (await recordCount(hallId)) === 1 && (await page.locator("[data-own-journals-archive]").count()) === 0, `archived=${restored.archived}`);
    const restoreAudit = await audit("own_journal.restore", hallId);
    check("archive.restore-audit", restoreAudit?.details?.title === `Зал ${STAMP}`, JSON.stringify(restoreAudit?.details ?? null));
    const twice = await api(`/api/journals/own/${hallId}/restore`, { method: "POST" });
    check("archive.restore-not-archived-404", twice.status === 404, `${twice.status}`);
    await go(page, hallUrl);
    await page.waitForSelector("[data-own-sheet-row]");
    check("archive.records-back", (await page.locator("[data-own-sheet-row]").count()) === 1);

    // ---------------------------------------------------------------- телефон: «+» открывает лист снизу
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ru-RU", storageState: await context.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, "phone");
    await go(mobile, `${BASE}/journals/own/${fridgeId}/edit`);
    await mobile.waitForSelector("[data-own-journal-builder]");
    const mobileBuilder = builderOf(mobile);
    await mobile.locator("[data-own-builder-scoring]").scrollIntoViewIfNeeded();
    await mobile.screenshot({ path: path.join(RAW, "17-phone-builder-top.png") });
    await mobile.locator("[data-own-sheet-add]").scrollIntoViewIfNeeded();
    await mobile.locator("[data-own-sheet-add]").click();
    const sheetRow = mobile.getByRole("button", { name: "Отметка", exact: true });
    await sheetRow.waitFor({ timeout: 10000 });
    await mobile.waitForTimeout(500);
    await mobile.screenshot({ path: path.join(RAW, "18-phone-add-sheet.png") });
    await sheetRow.click();
    await mobileBuilder.rename().waitFor({ timeout: 10000 });
    await mobile.waitForTimeout(800);
    check("phone.add-opens-title", (await mobile.evaluate(() => document.activeElement?.hasAttribute("data-own-sheet-rename") ?? false)) && (await mobileBuilder.columns()).length === 4);
    await mobileBuilder.rename().fill("Уплотнитель цел");
    await mobile.keyboard.press("Enter");
    await mobile.waitForFunction(() => !document.querySelector("[data-own-sheet-rename]"));
    check("phone.column-added", (await mobileBuilder.columns())[3] === "Уплотнитель цел", (await mobileBuilder.columns()).join("|"));
    await mobileBuilder.saved();
    await phone.close();

    // ---------------------------------------------------------------- AC2: шаблон на английском
    await db.query(`update "User" set locale = 'en' where id = $1`, [people[ADMIN].id]);
    const english = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "en-GB" });
    const en = await english.newPage();
    await login(en, ADMIN);
    await openWizard(en);
    const enText = flat(await en.locator("[data-own-journal-presets]").innerText());
    check("english.presets-named", enText.includes("Fridge temperatures") && !/[А-Яа-я]/.test(enText), enText.slice(0, 160));
    await en.screenshot({ path: path.join(RAW, "19-wizard-english.png") });
    await en.locator('[data-own-journal-preset="fridge"]').click();
    await en.waitForSelector('[data-own-journal-wizard="details"]');
    await en.locator("[data-own-journal-submit]").click();
    await toBuilder(en);
    const enJournal = await journal(await builderOf(en).id());
    const enTitles = questions(enJournal.definition).map((question) => question.title).join("|");
    check("english.fridge-in-english", enJournal.title === "Fridge temperature log" && enJournal.definition.sections[0].title === "Refrigeration" && enTitles === "Fridge or cold room|Temperature|Door closed tightly", `${enJournal.title}: ${enTitles}`);
    const enBuilder = flat(await en.locator("[data-own-journal-builder]").innerText());
    check("english.builder-texts", enBuilder.includes("Score in points") && !/Оценивать|Ответы|Дополнительно/.test(enBuilder));
    await english.close();
    await db.query(`update "User" set locale = $2 where id = $1`, [people[ADMIN].id, people[ADMIN].locale]);

    // ---------------------------------------------------------------- бесплатный тариф
    await api(`/api/journals/own/${copyId}`, { method: "DELETE" });
    await go(page, hallUrl);
    await page.waitForSelector("[data-own-journal-copy]");
    parked = (await db.query(`update "User" set "isActive" = false where "organizationId" = $1 and email <> $2 and "isActive" = true returning id`, [org.id, ADMIN])).rows.map((item) => item.id);
    const codes = (await db.query(`select code from "JournalTemplate" where "isActive" = true order by code`)).rows.map((item) => item.code);
    await db.query(`update "Organization" set "disabledJournalCodes" = $2::jsonb where id = $1`, [org.id, JSON.stringify(codes.filter((code) => code !== "hygiene"))]);
    await db.query(`update "Organization" set "subscriptionPlan" = 'free', "subscriptionEnd" = null, "trialEndsAt" = null, "createdAt" = now() - interval '120 days' where id = $1`, [org.id]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [JSON.stringify({ ...JSON.parse(trial.value), launchedAt: "2026-01-01T00:00:00.000Z" })]);
    let locked = null;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      locked = await api("/api/journals/own");
      if (locked.body?.unlocked === false) break;
      await page.waitForTimeout(1500);
    }
    check("free.feature-off", locked.body?.unlocked === false, JSON.stringify({ unlocked: locked.body?.unlocked }));
    // Страница открыта на платном тарифе, тариф сменился: «Сделать копию» открывает окно тарифа.
    const before = Number((await db.query(`select count(*) from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`, [org.id])).rows[0].count);
    await page.locator("[data-own-journal-copy]").click();
    await page.waitForSelector("[data-own-journal-paywall]", { timeout: 30000 });
    const after = Number((await db.query(`select count(*) from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`, [org.id])).rows[0].count);
    check("free.copy-opens-paywall", before === after);
    await shot(page, "20-free-copy-paywall.png");
    await page.keyboard.press("Escape");
    const lockedCopy = await post("/api/journals/own", { title: "Копия", start: { mode: "journal", journalId: hallId } });
    check("free.copy-402", lockedCopy.status === 402 && lockedCopy.body?.code === "billing_feature_locked", `${lockedCopy.status} ${lockedCopy.body?.code}`);
    const lockedRestore = await api(`/api/journals/own/${copyId}/restore`, { method: "POST" });
    check("free.restore-402", lockedRestore.status === 402 && lockedRestore.body?.code === "billing_feature_locked" && (await journal(copyId)).archived === true, `${lockedRestore.status} ${lockedRestore.body?.code}`);
    await go(page, `${BASE}/journals/own`);
    await page.waitForSelector("[data-own-journals-archive]");
    await page.locator("[data-own-journals-archive] summary").click();
    const lockedButton = page.locator(`[data-own-journal-archived="${copyId}"] [data-own-journal-restore]`);
    check("free.restore-marked", (await lockedButton.getAttribute("data-own-journal-restore")) === "locked" && (await lockedButton.locator("[data-own-journal-plan]").count()) === 1);
    await lockedButton.click();
    await page.waitForSelector("[data-own-journal-paywall]", { timeout: 15000 });
    check("free.restore-opens-paywall", (await journal(copyId)).archived === true);
    await shot(page, "21-free-archive.png");
    await restore();
    parked = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const back = await api("/api/journals/own");
      if (back.body?.unlocked === true) break;
      await page.waitForTimeout(1500);
    }

    // The transition from the login page logs a development-only React warning («script tag»), which can
    // arrive after the next page has opened; refused API calls are the checks above.
    const noise = consoleErrors.filter((line) => !/^\S+ \/login:/.test(line) && !/Encountered a script tag while rendering React component|favicon|Failed to load resource: the server responded with a status of (400|402|403|404|409|500)/.test(line));
    check("console.clean", noise.length === 0, noise.slice(0, 5).join(" | "));
  } catch (error) {
    // What was on the screen when a step did not happen.
    await shot(page, "failure.png").catch(() => undefined);
    console.error("screen:", flat(await page.locator("[role=dialog]").last().innerText().catch(() => "no dialog")).slice(0, 400));
    throw error;
  } finally {
    await restore().catch((error) => console.error("restore failed", error));
    await dropJournals().catch((error) => console.error("cleanup failed", error));
    await db.end();
    await browser.close();
    const failed = checks.filter((item) => !item.ok);
    fs.writeFileSync(path.join(RAW, "browser-pass.json"), `${JSON.stringify({ base: BASE, at: new Date().toISOString(), total: checks.length, failed: failed.length, checks }, null, 2)}\n`);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
