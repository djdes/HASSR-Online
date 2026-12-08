/**
 * Browser pass for «Заполнять прямо на листе» against a local database (spec AC1–AC7).
 *
 * Run from the repository root with the server on :3000 and the demo organization seeded:
 *   node .agent/tasks/own-journals-inline-2026-12-08/raw/browser-pass.cjs
 *
 * Writes screenshots next to this file and the list of checks to browser-pass.json.
 * Telegram is not configured locally: a message the code composes lands in TelegramLog with
 * «bot not configured», and that row is what the check reads. One demo person gets a test
 * Telegram chat for the run and the account is put on the free tariff for the lock checks;
 * both are restored at the end. Journals created by the run are deleted.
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
// A picture taken right after a key press catches a control halfway through its 150 ms colour change.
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
  const terms = page.getByRole("button", { name: "Принять и продолжить" });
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
  /** A 1×1 PNG as the evidence photo of a question of an inspection. */
  const upload = (inspectionId, questionId) =>
    page.evaluate(
      async ([inspection, question]) => {
        const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
        const form = new FormData();
        form.set("file", new File([bytes], "proof.png", { type: "image/png" }));
        form.set("inspectionId", inspection);
        form.set("questionId", question);
        form.set("purpose", "photo");
        form.set("instances", "{}");
        const response = await fetch("/api/checklists/attachments", { method: "POST", body: form });
        return { status: response.status, body: await response.json().catch(() => null) };
      },
      [inspectionId, questionId],
    );
  return { api, post, upload };
};

/**
 * A letter key the way a Russian keyboard layout sends it. Playwright types a non-Latin
 * character as inserted text, without a key event, and the answer switch of a cell is not a text field.
 */
const letter = (page, key) => page.evaluate((value) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })), key);

/** Helpers of the entry line of one page. */
const entryOf = (page) => {
  const control = (id) => page.locator(`[data-own-entry-cell="${id}"] [data-own-entry-control]`);
  /** Which entry cell holds the focus: criterion id, «save» for the save button, null otherwise. */
  const focused = () =>
    page.evaluate(() => {
      const node = document.activeElement;
      if (!node) return null;
      if (node.hasAttribute("data-own-entry-save")) return "save";
      return node.closest("[data-own-entry-cell]")?.getAttribute("data-own-entry-cell") ?? null;
    });
  const rows = () => page.locator("[data-own-sheet-row]").count();
  const waitRows = (count) => page.waitForFunction((n) => document.querySelectorAll('[data-own-sheet-table="rows"] [data-own-sheet-row]').length === n, count, { timeout: 30000 });
  const cells = () => page.locator("[data-own-entry-cell]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-entry-cell")));
  /** Every toast on the screen, newest first or last — the order is the library's business. */
  const toast = async () => (await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => [])).map(flat).join(" | ");
  /** Waits for a toast with the text; false when none came. */
  const sees = (text) =>
    page
      .waitForFunction((needle) => [...document.querySelectorAll("[data-sonner-toast]")].some((node) => node.textContent.replace(/\s+/g, " ").includes(needle)), text, { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
  return { control, focused, rows, waitRows, cells, toast, sees };
};

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  const org = (await db.query(`select o.id, o.timezone, o."subscriptionPlan", o."subscriptionEnd", o."trialEndsAt", o."createdAt", o."disabledJournalCodes" as codes from "User" u join "Organization" o on o.id = u."organizationId" where u.email = $1`, [ADMIN])).rows[0];
  if (!org) throw new Error("demo organization is not seeded");
  const people = Object.fromEntries((await db.query(`select id, email, name, "telegramChatId" as chat from "User" where email = any($1)`, [[ADMIN, COOK]])).rows.map((row) => [row.email, row]));
  const trial = (await db.query(`select value from "PlatformSetting" where key = 'billing.trial'`)).rows[0];
  let parked = [];

  const dropJournals = async () => {
    const ids = `select id from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`;
    await db.query(`delete from "ChecklistInspection" where "templateId" in (${ids})`, [org.id]);
    await db.query(`delete from "ChecklistAssignment" where "templateId" in (${ids})`, [org.id]);
    await db.query(`delete from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`, [org.id]);
  };
  const restore = async () => {
    for (const person of Object.values(people)) await db.query(`update "User" set "telegramChatId" = $2 where id = $1`, [person.id, person.chat]);
    await db.query(`update "Organization" set "disabledJournalCodes" = $2::jsonb where id = $1`, [org.id, JSON.stringify(org.codes)]);
    if (parked.length) await db.query(`update "User" set "isActive" = true where id = any($1)`, [parked]);
    await db.query(`update "Organization" set "subscriptionPlan" = $2, "subscriptionEnd" = $3, "trialEndsAt" = $4, "createdAt" = $5 where id = $1`, [org.id, org.subscriptionPlan, org.subscriptionEnd, org.trialEndsAt, org.createdAt]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [trial.value]);
  };
  const record = async (id) => (await db.query(`select id, status, answers, evidence, "completedAt", "completedById", "completedByName", "editedAt", "editedById", "editedByName", "updatedAt" from "ChecklistInspection" where id = $1`, [id])).rows[0];
  const records = async (journalId) => (await db.query(`select id, answers, "completedById", "completedAt" from "ChecklistInspection" where "templateId" = $1 and status = 'completed' order by "completedAt"`, [journalId])).rows;

  await dropJournals();
  await db.query(`delete from "TelegramLog" where kind = 'own_journal_violation' and "organizationId" = $1`, [org.id]);
  // The owner is the manager who is told about a violation: a test chat for the run.
  await db.query(`update "User" set "telegramChatId" = '900000001' where id = $1`, [people[ADMIN].id]);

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

  try {
    await login(page, ADMIN);
    const { api, post, upload } = apiOf(page);
    const definition = JSON.parse(fs.readFileSync(path.join(RAW, "journal-definition.json"), "utf8"));
    const create = async (title, form, structure = definition) => {
      const created = await post("/api/journals/own", { title, sheet: { form, frequency: "" }, start: { mode: "definition", definition: structure } });
      return created.body?.journal?.id ?? created.body?.id;
    };
    const rowsId = await create(`Камера строками ${STAMP}`, "rows");
    const daysId = await create(`Камера по дням ${STAMP}`, "days");
    check("journals.created", Boolean(rowsId) && Boolean(daysId), `${rowsId} ${daysId}`);
    const rowsUrl = `${BASE}/journals/own/${rowsId}`;
    const entry = entryOf(page);

    // ---------------------------------------------------------------- AC1: строка ввода
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    const firstCells = await entry.cells();
    check("rows.entry-row", (await page.locator("[data-own-sheet-entry]").count()) === 1 && (await page.locator('[data-own-sheet-table="rows"] tbody tr').first().getAttribute("data-own-sheet-entry")) !== null);
    check("rows.cell-controls", firstCells.join(",") === "q-temp,q-door,q-clean,q-state,q-photo", firstCells.join(","));
    const tags = await page.locator("[data-own-entry-cell]").evaluateAll((nodes) => nodes.map((node) => `${node.getAttribute("data-own-entry-cell")}:${node.firstElementChild.tagName.toLowerCase()}${node.firstElementChild.getAttribute("role") ? `[${node.firstElementChild.getAttribute("role")}]` : ""}`));
    check("rows.control-kinds", tags.join(" ") === "q-temp:input q-door:div[radiogroup] q-clean:div[radiogroup] q-state:select q-photo:button", tags.join(" "));
    check("rows.hidden-criterion-no-control", !firstCells.includes("q-fix"));
    check("repeat.absent-without-record", (await page.locator("[data-own-entry-repeat]").count()) === 0);
    const sheetWidth = () => page.locator("[data-own-journal-sheet] > div").evaluate((node) => Math.round(node.getBoundingClientRect().width));
    const tableWidth = () => page.locator("[data-own-sheet-table]").evaluate((node) => Math.round(node.getBoundingClientRect().width));
    const withEntry = { sheet: await sheetWidth(), table: await tableWidth() };
    await shot(page, "01-rows-entry-empty.png");

    // Набираем строку: Tab слева направо, Enter сохраняет.
    await entry.control("q-temp").click();
    await page.keyboard.type("4,5");
    await page.keyboard.press("Tab");
    const afterTemp = await entry.focused();
    await letter(page, "д");
    await page.keyboard.press("Tab");
    const afterDoor = await entry.focused();
    await page.keyboard.type("+");
    await page.keyboard.press("Tab");
    const afterClean = await entry.focused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Tab");
    const afterState = await entry.focused();
    await page.keyboard.press("Tab");
    const afterPhoto = await entry.focused();
    check("rows.tab-order", [afterTemp, afterDoor, afterClean, afterState, afterPhoto].join(">") === "q-door>q-clean>q-state>q-photo>save", [afterTemp, afterDoor, afterClean, afterState, afterPhoto].join(">"));
    const typedDoor = await page.locator('[data-own-entry-cell="q-door"] [aria-checked="true"]').getAttribute("data-own-entry-option");
    const typedClean = await page.locator('[data-own-entry-cell="q-clean"] [aria-checked="true"]').getAttribute("data-own-entry-option");
    check("rows.keys-set-answers", typedDoor === "yes" && typedClean === "true" && (await entry.control("q-state").inputValue()) === "ok", `${typedDoor} ${typedClean} ${await entry.control("q-state").inputValue()}`);
    await shot(page, "02-rows-entry-typed.png");
    await entry.control("q-state").focus();
    await page.keyboard.press("Enter");
    await entry.waitRows(1);
    const first = (await records(rowsId))[0];
    check("rows.enter-saves", first && first.answers["q-temp"] === 4.5 && first.answers["q-door"] === "yes" && first.answers["q-clean"] === true && first.answers["q-state"] === "ok", JSON.stringify(first?.answers ?? null));
    check("rows.saved-toast", await entry.sees("Запись сохранена"), await entry.toast());
    await page.waitForFunction(() => document.activeElement?.closest("[data-own-entry-cell]")?.getAttribute("data-own-entry-cell") === "q-temp", null, { timeout: 15000 }).catch(() => undefined);
    check("rows.entry-reset-focus-first", (await entry.focused()) === "q-temp" && (await entry.control("q-temp").inputValue()) === "" && (await page.locator('[data-own-entry-cell] [aria-checked="true"]').count()) === 0, `${await entry.focused()} «${await entry.control("q-temp").inputValue()}»`);
    const rowText = flat(await page.locator("[data-own-sheet-row]").first().innerText());
    check("rows.record-on-sheet", rowText.includes("4,5") && rowText.includes("Норма") && rowText.includes(people[ADMIN].name), rowText);

    // Лист со строкой ввода не шире, чем без неё (прошлый месяц — без ввода).
    const lastMonth = await context.newPage();
    await go(lastMonth, `${rowsUrl}?month=2026-11`);
    await lastMonth.waitForSelector("[data-own-journal-sheet]");
    const without = {
      sheet: await lastMonth.locator("[data-own-journal-sheet] > div").evaluate((node) => Math.round(node.getBoundingClientRect().width)),
      table: await lastMonth.locator("[data-own-sheet-table]").evaluate((node) => Math.round(node.getBoundingClientRect().width)),
      entry: await lastMonth.locator("[data-own-sheet-entry]").count(),
    };
    check("rows.no-entry-on-past-month", without.entry === 0);
    check("rows.sheet-not-wider", withEntry.sheet === without.sheet && withEntry.table === without.table, `${JSON.stringify(withEntry)} / ${JSON.stringify(without)}`);
    await lastMonth.close();

    // Значение вне нормы подсвечено до сохранения; условие открывает скрытый критерий.
    await entry.control("q-temp").fill("7");
    check("rows.violation-tint", (await page.locator('[data-own-entry-cell="q-temp"]').getAttribute("data-violation")) === "true");
    await entry.control("q-door").focus();
    await letter(page, "н");
    await entry.control("q-state").selectOption("ice");
    await page.waitForSelector('[data-own-entry-cell="q-fix"]');
    check("rows.condition-shows-criterion", (await entry.cells()).includes("q-fix"));
    await entry.control("q-fix").fill("Разморозили, протёрли");
    await shot(page, "03-rows-entry-violation.png");
    await page.keyboard.press("Enter");
    await entry.waitRows(2);
    const second = (await records(rowsId))[1];
    check("rows.violation-saved", second && second.answers["q-temp"] === 7 && second.answers["q-door"] === "no" && second.answers["q-fix"] === "Разморозили, протёрли", JSON.stringify(second?.answers ?? null));
    check("rows.violation-toast", await entry.sees("3 нарушения"), await entry.toast());
    check("rows.violation-cells", (await page.locator('[data-own-sheet-row] [data-own-sheet-cell][data-violation="true"]').count()) === 3);

    // ---------------------------------------------------------------- AC3: те же правила, что в окне
    await entry.control("q-clean").focus();
    await page.keyboard.type("+");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-own-entry-error]");
    const marked = await page.locator('[data-own-entry-cell][data-error="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-entry-cell")));
    check("rules.required-marked", marked.join(",") === "q-temp,q-door" && (await entry.rows()) === 2, `${marked.join(",")} строк ${await entry.rows()}`);
    check("rules.required-message", flat(await page.locator("[data-own-entry-error]").innerText()).includes("Температура") && (await entry.focused()) === "q-temp", flat(await page.locator("[data-own-entry-error]").innerText()));
    await shot(page, "04-rows-entry-required.png");
    await entry.control("q-temp").fill("тепло");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    check("rules.not-a-number", flat(await page.locator("[data-own-entry-error]").innerText()).includes("Введите число") && (await entry.rows()) === 2, flat(await page.locator("[data-own-entry-error]").innerText()));
    // Пустая строка по Enter ничего не создаёт.
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    await entry.control("q-temp").click();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    check("rules.empty-row-not-saved", (await entry.sees("Заполните хотя бы одну клетку")) && (await records(rowsId)).length === 2, await entry.toast());

    // Ответ, которому нужен комментарий: окно открывается с набранным и говорит почему.
    await entry.control("q-temp").fill("9");
    await entry.control("q-door").focus();
    await letter(page, "д");
    await page.keyboard.press("Enter");
    const dialog = page.locator("[data-own-journal-fill]");
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-reason]");
    const carried = { temp: await dialog.locator('input[type="number"]').first().inputValue(), yes: await dialog.getByRole("button", { name: "Да", exact: true }).first().getAttribute("aria-pressed") };
    check("rules.comment-opens-dialog", (await dialog.getAttribute("data-own-journal-fill")) === "new" && (await page.locator("[data-own-journal-fill-reason]").getAttribute("data-own-journal-fill-reason")) === "comment");
    check("rules.dialog-keeps-typed", carried.temp === "9" && carried.yes === "true", JSON.stringify(carried));
    await page.waitForTimeout(300);
    await shot(page, "05-dialog-comment-reason.png");
    await dialog.locator("textarea").first().fill("Дверь долго была открыта при приёмке");
    await dialog.locator("[data-own-journal-fill-save]").click();
    await dialog.waitFor({ state: "detached", timeout: 30000 });
    await entry.waitRows(3);
    const third = (await records(rowsId))[2];
    const thirdRow = await record(third.id);
    check("rules.comment-record-saved", third.answers["q-temp"] === 9 && thirdRow.evidence?.["q-temp"]?.comment === "Дверь долго была открыта при приёмке", JSON.stringify(thirdRow.evidence));
    check("rules.entry-empty-after-dialog", (await entry.control("q-temp").inputValue()) === "" && (await page.locator('[data-own-entry-cell] [aria-checked="true"]').count()) === 0);
    check("rules.note-on-sheet", flat(await page.locator("[data-own-sheet-row]").nth(2).innerText()).includes("Дверь долго была открыта"));

    // Обязательный критерий без ввода в клетке: окно с причиной «заполняется только в окне».
    const strict = JSON.parse(JSON.stringify(definition));
    strict.sections[0].categories[0].questions = [
      { ...definition.sections[0].categories[0].questions[0], logic: undefined },
      { id: "q-when", title: "Когда проверили", description: "", type: "datetime", active: true, required: true, weight: 0, min: 0, max: 10, options: [] },
    ];
    const strictId = await create(`Камера со временем ${STAMP}`, "rows", strict);
    await go(page, `${BASE}/journals/own/${strictId}`);
    await page.waitForSelector("[data-own-sheet-entry]");
    await entry.control("q-temp").fill("4");
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-reason]");
    check("rules.control-opens-dialog", (await page.locator("[data-own-journal-fill-reason]").getAttribute("data-own-journal-fill-reason")) === "control" && (await dialog.locator('input[type="number"]').first().inputValue()) === "4");
    await dialog.locator('input[type="datetime-local"]').fill("2026-12-08T10:30");
    await dialog.locator("[data-own-journal-fill-save]").click();
    await dialog.waitFor({ state: "detached", timeout: 30000 });
    await entry.waitRows(1);
    check("rules.control-record-saved", (await records(strictId))[0]?.answers["q-when"] === "2026-12-08T10:30");

    // Отказ сервера: сообщение показано, набранное в строке осталось.
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    const failing = (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Сервер недоступен" }) }) : route.continue());
    await page.route("**/api/checklists/inspections/*", failing);
    await entry.control("q-temp").fill("3");
    await entry.control("q-door").focus();
    await letter(page, "д");
    await page.keyboard.press("Enter");
    check("rules.server-refusal-keeps-row", (await entry.sees("Сервер недоступен")) && (await entry.control("q-temp").inputValue()) === "3" && (await records(rowsId)).length === 3, `${await entry.toast()} «${await entry.control("q-temp").inputValue()}»`);
    await page.unroute("**/api/checklists/inspections/*", failing);

    // ---------------------------------------------------------------- AC4: «как в прошлый раз»
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    check("repeat.button", (await page.locator("[data-own-entry-repeat]").count()) === 1 && flat(await page.locator("[data-own-entry-repeat]").innerText()) === "Как в прошлый раз");
    await page.locator("[data-own-entry-repeat]").click();
    const repeated = { temp: await entry.control("q-temp").inputValue(), door: await page.locator('[data-own-entry-cell="q-door"] [aria-checked="true"]').getAttribute("data-own-entry-option") };
    check("repeat.fills-cells", repeated.temp === "9" && repeated.door === "yes" && (await records(rowsId)).length === 3, JSON.stringify(repeated));
    await shot(page, "06-rows-repeat.png");
    // Комментарий прошлого раза не переносится: запись с 9 °C снова просит его.
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-reason]");
    check("repeat.comment-not-copied", (await dialog.locator("textarea").first().inputValue()) === "");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await entry.control("q-temp").fill("4");
    // This record is saved with the mouse: the button «Записать» of the entry row.
    await page.locator("[data-own-entry-save]").click();
    await entry.waitRows(4);
    check("rows.save-button-saves", (await records(rowsId)).length === 4 && (await entry.control("q-temp").inputValue()) === "", `${(await records(rowsId)).length} записей`);
    check("repeat.saved-after-change", (await records(rowsId))[3]?.answers["q-temp"] === 4 && (await records(rowsId))[3]?.answers["q-door"] === "yes");
    // Та же кнопка в окне.
    await page.locator("[data-own-journal-fill-open]").click();
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-repeat]");
    await page.locator("[data-own-journal-fill-repeat]").click();
    check("repeat.in-dialog", (await dialog.locator('input[type="number"]').first().inputValue()) === "4" && (await dialog.getByRole("button", { name: "Да", exact: true }).first().getAttribute("aria-pressed")) === "true");
    await shot(page, "07-dialog-repeat.png");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });

    // ---------------------------------------------------------------- AC5 и AC6: исправление записи
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    const before = await record(first.id);
    check("edit.pencil-on-every-row-for-manager", (await page.locator("[data-own-sheet-edit]").count()) === 4);
    await page.locator(`[data-own-sheet-edit="${first.id}"]`).click();
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-edit-note]");
    check("edit.dialog-has-record", (await dialog.getAttribute("data-own-journal-fill")) === "edit" && (await dialog.locator('input[type="number"]').first().inputValue()) === "4.5" && flat(await dialog.innerText()).includes("Исправление записи"), await dialog.locator('input[type="number"]').first().inputValue());
    await page.waitForTimeout(300);
    await shot(page, "08-dialog-edit.png");
    // Без изменений: отметки нет.
    await dialog.locator("[data-own-journal-fill-save]").click();
    await dialog.waitFor({ state: "detached", timeout: 30000 });
    check("edit.unchanged-no-mark", (await entry.sees("Изменений нет")) && (await record(first.id)).editedAt === null, await entry.toast());
    // Исправляем значение.
    await page.locator(`[data-own-sheet-edit="${first.id}"]`).click();
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-edit-note]");
    await dialog.locator('input[type="number"]').first().fill("5");
    await dialog.locator("[data-own-journal-fill-save]").click();
    await dialog.waitFor({ state: "detached", timeout: 30000 });
    await page.waitForSelector("[data-own-sheet-edited]", { timeout: 30000 });
    const after = await record(first.id);
    check("edit.toast", await entry.sees("Запись исправлена"), await entry.toast());
    check(
      "edit.keeps-time-and-author",
      after.answers["q-temp"] === 5 && after.completedAt.getTime() === before.completedAt.getTime() && after.completedById === before.completedById && after.completedByName === before.completedByName,
      `${after.completedAt.toISOString()} ${after.completedByName}`,
    );
    check("edit.mark-fields", after.editedAt !== null && after.editedById === people[ADMIN].id && after.editedByName === people[ADMIN].name, `${after.editedAt?.toISOString()} ${after.editedByName}`);
    const firstRowText = flat(await page.locator(`[data-own-sheet-row="${first.id}"]`).innerText());
    const legend = flat(await page.locator("[data-own-sheet-edits]").innerText());
    check("mark.row", firstRowText.includes("испр.") && firstRowText.includes("5") && (await page.locator("[data-own-sheet-edited]").count()) === 1, firstRowText);
    check("mark.legend", legend.startsWith("Исправления: № 1 — ") && legend.includes(people[ADMIN].name), legend);
    const audit = (await db.query(`select details from "AuditLog" where action = 'own_journal.record_edit' and "entityId" = $1 order by "createdAt" desc limit 1`, [first.id])).rows[0];
    const change = audit?.details?.changes?.[0];
    check("edit.audit", audit?.details?.changes?.length === 1 && change.questionId === "q-temp" && change.before === "4,5" && change.after === "5", JSON.stringify(audit?.details ?? null));
    await shot(page, "09-rows-edited.png");

    // Правила сервера: устаревшая вкладка, пустой обязательный ответ.
    const stale = await post(`/api/journals/own/${rowsId}/records/${first.id}`, { answers: { ...after.answers, "q-temp": 3 }, evidence: {}, updatedAt: before.updatedAt.toISOString() }, "PATCH");
    check("edit.stale-409", stale.status === 409, `${stale.status}`);
    const invalid = await post(`/api/journals/own/${rowsId}/records/${first.id}`, { answers: { "q-door": "yes" }, evidence: {}, updatedAt: after.updatedAt.toISOString() }, "PATCH");
    check("edit.validates", invalid.status === 400 && Boolean(invalid.body?.errors?.["q-temp"]), `${invalid.status} ${JSON.stringify(invalid.body?.errors ?? null)}`);
    // Руководитель исправил свою запись так, что появилось нарушение: себе о своём исправлении он не пишет.
    await db.query(`delete from "TelegramLog" where kind = 'own_journal_violation' and "organizationId" = $1`, [org.id]);
    const toViolation = await post(`/api/journals/own/${rowsId}/records/${first.id}`, { answers: { ...after.answers, "q-temp": 7 }, evidence: {}, updatedAt: after.updatedAt.toISOString() }, "PATCH");
    await page.waitForTimeout(2500);
    const toSelf = (await db.query(`select count(*)::int as n from "TelegramLog" where kind = 'own_journal_violation' and "dedupeKey" like $1`, [`own-journal-violation:${first.id}:%`])).rows[0].n;
    check("edit.violation-recounted", toViolation.status === 200 && toViolation.body?.violations === 1 && toSelf === 0, `${toViolation.status} ${JSON.stringify(toViolation.body)} сообщений себе ${toSelf}`);
    // Файл к исправляемой записи добавить можно.
    const proof = await upload(first.id, "q-temp");
    check("edit.file-to-record", proof.status === 201 && /^file:/.test(proof.body?.attachment?.ref ?? ""), `${proof.status} ${JSON.stringify(proof.body).slice(0, 120)}`);

    // Печать: строка ввода — пустая строка, отметка и расшифровка печатаются.
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    await page.emulateMedia({ media: "print" });
    const printed = {
      controls: await page.locator("[data-own-entry-cell]").evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().width > 0).length),
      save: await page.locator("[data-own-entry-save]").isVisible(),
      hint: await page.locator("[data-own-entry-hint]").isVisible(),
      height: await page.locator("[data-own-sheet-entry]").evaluate((node) => Math.round(node.getBoundingClientRect().height)),
      blank: await page.locator("[data-own-sheet-blank]").first().evaluate((node) => Math.round(node.getBoundingClientRect().height)),
      text: flat(await page.locator("[data-own-sheet-entry]").innerText()),
      edits: await page.locator("[data-own-sheet-edits]").isVisible(),
      pencil: await page.locator("[data-own-sheet-edit]").first().isVisible(),
    };
    check("print.entry-is-empty-line", printed.controls === 0 && !printed.save && !printed.hint && printed.height === printed.blank && printed.text === "", JSON.stringify(printed));
    check("print.mark-printed", printed.edits && !printed.pencil);
    await shot(page, "10-rows-print.png", { fullPage: true });
    await page.emulateMedia({ media: null });

    // ---------------------------------------------------------------- автор исправляет свою запись в день записи
    const staff = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" });
    const cook = await staff.newPage();
    watch(cook, "cook");
    await login(cook, COOK);
    const cookApi = apiOf(cook);
    const cookEntry = entryOf(cook);
    await go(cook, rowsUrl);
    await cook.waitForSelector("[data-own-sheet-entry]");
    await cookEntry.control("q-temp").fill("3,5");
    await cookEntry.control("q-door").focus();
    await letter(cook, "д");
    await cook.keyboard.press("Enter");
    await cookEntry.waitRows(5);
    const mine = (await db.query(`select id from "ChecklistInspection" where "templateId" = $1 and "completedById" = $2`, [rowsId, people[COOK].id])).rows[0];
    check("author.inline-record", Boolean(mine) && flat(await cook.locator(`[data-own-sheet-row="${mine?.id}"]`).innerText()).includes(people[COOK].name));
    const pencils = await cook.locator("[data-own-sheet-edit]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-sheet-edit")));
    check("author.pencil-only-own", pencils.length === 1 && pencils[0] === mine.id, pencils.join(","));
    check("author.no-delete", (await cook.locator('[data-own-sheet-row] button[aria-label="Удалить запись"]').count()) === 0);
    await cook.locator(`[data-own-sheet-edit="${mine.id}"]`).click();
    const cookDialog = cook.locator("[data-own-journal-fill]");
    await cookDialog.waitFor();
    await cook.waitForSelector("[data-own-journal-fill-edit-note]");
    await cookDialog.locator('input[type="number"]').first().fill("4");
    await cookDialog.locator("[data-own-journal-fill-save]").click();
    await cookDialog.waitFor({ state: "detached", timeout: 30000 });
    await cook.waitForSelector(`[data-own-sheet-row="${mine.id}"] [data-own-sheet-edited]`, { timeout: 30000 });
    const mineAfter = await record(mine.id);
    check("author.corrects-own-today", mineAfter.answers["q-temp"] === 4 && mineAfter.editedById === people[COOK].id, JSON.stringify(mineAfter.answers));
    await shot(cook, "11-cook-corrected.png");
    // Исправление, после которого осталось нарушение, — сообщение руководителю (не автору и не тому, кто исправил).
    const cookViolation = await cookApi.post(`/api/journals/own/${rowsId}/records/${mine.id}`, { answers: { "q-temp": 7, "q-door": "yes" }, evidence: {}, updatedAt: mineAfter.updatedAt.toISOString() }, "PATCH");
    let notice = [];
    for (let attempt = 0; attempt < 20 && notice.length === 0; attempt += 1) {
      await cook.waitForTimeout(500);
      notice = (await db.query(`select body, "userId" from "TelegramLog" where kind = 'own_journal_violation' and "dedupeKey" like $1`, [`own-journal-violation:${mine.id}:%`])).rows;
    }
    check(
      "edit.violation-notice",
      cookViolation.status === 200 && cookViolation.body?.violations === 1 && notice.some((row) => row.userId === people[ADMIN].id) && !notice.some((row) => row.userId === people[COOK].id),
      `${cookViolation.status} ${JSON.stringify(cookViolation.body)} сообщений ${notice.length}`,
    );
    if (notice[0]) fs.writeFileSync(path.join(RAW, "telegram-violation-after-edit.txt"), `${notice[0].body}\n`);
    const foreign = await cookApi.post(`/api/journals/own/${rowsId}/records/${first.id}`, { answers: { "q-temp": 4, "q-door": "yes" }, evidence: {}, updatedAt: (await record(first.id)).updatedAt.toISOString() }, "PATCH");
    check("author.foreign-record-403", foreign.status === 403, `${foreign.status} ${foreign.body?.error ?? ""}`);
    // Вчерашняя запись — уже документ: автор её не правит и файл к ней не добавит.
    await db.query(`update "ChecklistInspection" set "completedAt" = "completedAt" - interval '1 day' where id = $1`, [mine.id]);
    const yesterday = await cookApi.post(`/api/journals/own/${rowsId}/records/${mine.id}`, { answers: { "q-temp": 5, "q-door": "yes" }, evidence: {}, updatedAt: (await record(mine.id)).updatedAt.toISOString() }, "PATCH");
    check("author.yesterday-403", yesterday.status === 403, `${yesterday.status} ${yesterday.body?.error ?? ""}`);
    const lateFile = await cookApi.upload(mine.id, "q-temp");
    check("author.yesterday-no-file", lateFile.status === 409, `${lateFile.status}`);
    await go(cook, rowsUrl);
    await cook.waitForSelector("[data-own-sheet-entry]");
    check("author.yesterday-no-pencil", (await cook.locator("[data-own-sheet-edit]").count()) === 0);
    // Руководитель правит и вчерашнюю.
    const byManager = await post(`/api/journals/own/${rowsId}/records/${mine.id}`, { answers: { "q-temp": 5, "q-door": "yes" }, evidence: {}, updatedAt: (await record(mine.id)).updatedAt.toISOString() }, "PATCH");
    check("manager.corrects-yesterday", byManager.status === 200 && byManager.body?.changed === true, `${byManager.status}`);

    // ---------------------------------------------------------------- AC2: столбец сегодняшнего дня
    const daysUrl = `${BASE}/journals/own/${daysId}`;
    await go(page, daysUrl);
    await page.waitForSelector("[data-own-sheet-entry-day]");
    const today = Number(await page.locator("[data-own-sheet-entry-day]").getAttribute("data-own-sheet-entry-day"));
    const todayHere = Number(new Intl.DateTimeFormat("en-GB", { timeZone: org.timezone, day: "numeric" }).format(new Date()));
    check("days.entry-column-today", today === todayHere && (await entry.cells()).join(",") === "q-temp,q-door,q-clean,q-state,q-photo", `${today} ${(await entry.cells()).join(",")}`);
    const daysWith = { sheet: await sheetWidth(), table: await tableWidth() };
    await shot(page, "12-days-entry-empty.png");
    await entry.control("q-temp").click();
    await page.keyboard.type("3");
    await page.keyboard.press("Tab");
    const downDoor = await entry.focused();
    await page.keyboard.type("+");
    await page.keyboard.press("Tab");
    const downClean = await entry.focused();
    await page.keyboard.press("Tab");
    const downState = await entry.focused();
    check("days.tab-goes-down", [downDoor, downClean, downState].join(">") === "q-door>q-clean>q-state", [downDoor, downClean, downState].join(">"));
    await shot(page, "13-days-entry-typed.png");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-own-sheet-entry-day]", { state: "detached", timeout: 30000 });
    const dayRecord = (await records(daysId))[0];
    check("days.enter-saves", dayRecord?.answers["q-temp"] === 3 && dayRecord?.answers["q-door"] === "yes", JSON.stringify(dayRecord?.answers ?? null));
    const column = await page.locator('[data-own-sheet-row="q-temp"] [data-own-sheet-cell]').nth(today - 1).innerText();
    check("days.column-shows-record", flat(column) === "3" && (await page.locator("[data-own-entry-cell]").count()) === 0, flat(column));
    const daysWithout = { sheet: await sheetWidth(), table: await tableWidth() };
    check("days.sheet-not-wider", daysWith.sheet === daysWithout.sheet && daysWith.table === daysWithout.table, `${JSON.stringify(daysWith)} / ${JSON.stringify(daysWithout)}`);
    // Исправление из списка «Записи за месяц»: звёздочка в клетке дня и строка под листом.
    await page.locator(`[data-own-journal-record-edit="${dayRecord.id}"]`).click();
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-edit-note]");
    await dialog.locator('input[type="number"]').first().fill("4");
    await dialog.locator("[data-own-journal-fill-save]").click();
    await dialog.waitFor({ state: "detached", timeout: 30000 });
    await page.waitForSelector("[data-own-journal-record-edited]", { timeout: 30000 });
    const dayLegend = flat(await page.locator("[data-own-sheet-edits]").innerText());
    const listText = flat(await page.locator(`[data-own-journal-record="${dayRecord.id}"]`).innerText());
    check("mark.days-legend", dayLegend.includes(`Исправления: ${today}-е число — ${people[ADMIN].name}`), dayLegend);
    check("mark.days-list", listText.includes("испр.") && listText.includes(people[ADMIN].name), listText);
    check("mark.days-cell", flat(await page.locator('[data-own-sheet-table="days"] tbody tr').last().locator("td").nth(today).innerText()).endsWith("*"));
    await shot(page, "14-days-edited.png");

    // ---------------------------------------------------------------- тёмная тема и телефон
    const useTheme = async (target, theme) => {
      await target.evaluate((value) => {
        window.localStorage.setItem("wesetup-app-theme", value);
        window.localStorage.setItem("wesetup-theme-mode", value);
        window.localStorage.setItem("wesetup-theme-auto-schedule", "0");
        document.cookie = `wesetup-theme=${value}; Path=/; Max-Age=86400; SameSite=Lax`;
      }, theme);
    };
    await useTheme(page, "dark");
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    await entry.control("q-temp").fill("7");
    await entry.control("q-door").focus();
    await letter(page, "н");
    await shot(page, "15-rows-entry-dark.png");
    await page.locator(`[data-own-sheet-edit="${first.id}"]`).click();
    await dialog.waitFor();
    await page.waitForSelector("[data-own-journal-fill-edit-note]");
    await page.waitForTimeout(300);
    await shot(page, "16-dialog-edit-dark.png");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await useTheme(page, "light");
    // Кнопка строки — не вторая главная кнопка страницы.
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
    const saveFill = await page.locator("[data-own-entry-save]").evaluate((node) => getComputedStyle(node).backgroundColor);
    check("look.one-primary", saveFill !== "rgb(85, 102, 246)", saveFill);

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ru-RU", storageState: await context.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, "phone");
    await go(mobile, rowsUrl);
    await mobile.waitForSelector("[data-own-sheet-entry]");
    const onPhone = {
      controls: await mobile.locator("[data-own-entry-cell]").evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().width > 0).length),
      hint: await mobile.locator("[data-own-entry-hint]").isVisible(),
      fill: await mobile.locator("[data-own-journal-fill-open]").isVisible(),
    };
    check("phone.plain-empty-line", onPhone.controls === 0 && !onPhone.hint && onPhone.fill, JSON.stringify(onPhone));
    await mobile.screenshot({ path: path.join(RAW, "17-phone-rows.png") });
    await phone.close();

    // ---------------------------------------------------------------- бесплатный тариф
    // Страница открыта на платном тарифе, тариф сменился: Enter в строке открывает окно тарифа.
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-sheet-entry]");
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
    const count = (await records(rowsId)).length;
    await entry.control("q-temp").fill("4");
    await entry.control("q-door").focus();
    await letter(page, "д");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-own-journal-paywall]", { timeout: 30000 });
    check("free.enter-opens-paywall", (await records(rowsId)).length === count && (await entry.control("q-temp").inputValue()) === "4");
    await shot(page, "18-free-paywall.png");
    await page.keyboard.press("Escape");
    const lockedEdit = await post(`/api/journals/own/${rowsId}/records/${first.id}`, { answers: { "q-temp": 4, "q-door": "yes" }, evidence: {}, updatedAt: (await record(first.id)).updatedAt.toISOString() }, "PATCH");
    check("free.edit-402", lockedEdit.status === 402 && lockedEdit.body?.code === "billing_feature_locked", `${lockedEdit.status} ${lockedEdit.body?.code}`);
    const lockedFile = await upload(first.id, "q-temp");
    check("free.no-file-to-record", lockedFile.status === 409, `${lockedFile.status}`);
    await go(page, rowsUrl);
    await page.waitForSelector("[data-own-journal-page]");
    check("free.no-entry-row", (await page.locator("[data-own-sheet-entry]").count()) === 0 && (await page.locator("[data-own-entry-hint]").count()) === 0);
    await page.locator(`[data-own-sheet-edit="${first.id}"]`).click();
    await page.waitForSelector("[data-own-journal-paywall]", { timeout: 15000 });
    check("free.pencil-opens-paywall", (await page.locator("[data-own-journal-fill]").count()) === 0);
    await shot(page, "19-free-journal.png");
    await restore();
    parked = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const back = await api("/api/journals/own");
      if (back.body?.unlocked === true) break;
      await page.waitForTimeout(1500);
    }

    // The transition from the login page logs a development-only React warning («script tag»), which can
    // arrive after the next page has opened; refused API calls are the checks above.
    const noise = consoleErrors.filter((line) => !/^\S+ \/login:/.test(line) && !/Encountered a script tag while rendering React component|favicon|Failed to load resource: the server responded with a status of (400|402|403|409|500)/.test(line));
    check("console.clean", noise.length === 0, noise.slice(0, 5).join(" | "));
    await staff.close();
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
