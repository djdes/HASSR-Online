/**
 * Browser pass for «Кто заполняет, выгрузка, проверка, QR и Telegram» against a local database
 * (spec AC1–AC8 of own-journals-reach-2026-12-08).
 *
 * Run from the repository root with the server on :3000 started as
 *   CRON_SECRET=local-pass TELEGRAM_BOT_USERNAME=wesetup_local_bot npm run dev
 * and the demo organization seeded:
 *   node .agent/tasks/own-journals-reach-2026-12-08/raw/browser-pass.cjs
 *
 * Writes screenshots and downloaded files next to this file and the list of checks to
 * browser-pass.json. The run creates two positions, own journals, an inspector link, a second
 * organization and two objects; all of it is removed at the end, the tariff, the people's
 * positions and Telegram links are restored.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { Client } = require("pg");
const ExcelJS = require("exceljs");
const jsQR = require("jsqr");
const { PNG } = require("pngjs");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const RAW = __dirname;
const ROOT = path.resolve(RAW, "../../../..");
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/haccp_online?sslmode=disable";
const CRON = process.env.CRON_SECRET || "local-pass";
const BOT = process.env.TELEGRAM_BOT_USERNAME || "wesetup_local_bot";
const PASSWORD = "admin1234";
const ADMIN = "admin@haccp.local";
const COOK = "hotcook1@haccp.local";
const STAMP = Date.now().toString(36);
const COOK_CHAT = "990000002";
const OWNER_CHAT = "990000001";

const checks = [];
function check(id, ok, detail = "") {
  checks.push({ id, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${id}${detail ? ` — ${detail}` : ""}`);
}
const shot = async (page, name, options = {}) => {
  await page.waitForTimeout(350);
  return page.screenshot({ path: path.join(RAW, name), ...options });
};
const quiet = (page) => page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
async function go(page, url) {
  const response = await page.goto(url, { waitUntil: "load" });
  await quiet(page);
  return response;
}
const flat = (text) => String(text).replace(/\s+/g, " ").trim();

async function signInHere(page, email) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.fill("#email", email);
    await page.fill("#password", PASSWORD);
    await page.waitForTimeout(400);
    if ((await page.inputValue("#email")) === email && (await page.inputValue("#password")) === PASSWORD) break;
  }
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60000 }), page.click('button[type="submit"]')]);
  const terms = page.getByRole("button", { name: /Принять и продолжить|Accept and continue/ });
  if (await terms.isVisible({ timeout: 8000 }).catch(() => false)) {
    await page.getByRole("checkbox").first().click();
    await terms.click();
    await terms.waitFor({ state: "detached", timeout: 20000 });
  }
}
async function login(page, email) {
  await go(page, `${BASE}/login`);
  await signInHere(page, email);
}

const apiOf = (page) => {
  const api = (url, init) =>
    page.evaluate(
      async ([target, options]) => {
        const response = await fetch(target, options);
        return { status: response.status, type: response.headers.get("content-type") ?? "", body: await response.json().catch(() => null) };
      },
      [url, init ?? {}],
    );
  const post = (url, body, method = "POST") => api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { api, post };
};

async function cron(query = "") {
  const response = await fetch(`${BASE}/api/cron/checklist-reminders${query}`, { headers: { Authorization: `Bearer ${CRON}` } });
  return { status: response.status, body: await response.json().catch(() => null) };
}
function clockTime(timeZone, shift) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  const read = (type) => Number(parts.find((part) => part.type === type).value);
  const minutes = Math.min(read("hour") * 60 + read("minute") + shift, 23 * 60 + 55);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
function monthKeyIn(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year").value}-${parts.find((part) => part.type === "month").value}`;
}
function shiftMonth(key, by) {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

const question = (id, title, type, extra = {}) => ({ id, title, description: "", type, active: true, required: false, weight: 1, min: type === "number" ? -1000 : 0, max: type === "number" ? 100000 : 10, options: [], ...extra });
const section = (id, title, questions) => ({ id, title, active: true, categories: [{ id: `c-${id}`, title, active: true, questions }] });
/** «Записи строками», два раздела: шапка листа в две строки. */
const ROWS_DEFINITION = {
  description: "",
  sections: [
    section("s-cold", "Камера", [
      question("q-temp", "Температура, °C", "number", { required: true, violation: { operator: "not_between", value: 2, upper: 6 } }),
      question("q-door", "Дверь закрыта", "yes_no", { required: true }),
    ]),
    section("s-act", "Действия", [question("q-note", "Что сделали", "text", { weight: 0 })]),
  ],
};
const DAYS_DEFINITION = {
  description: "",
  sections: [section("s-hall", "Зал", [question("q-floor", "Пол вымыт", "yes_no", { required: true }), question("q-tables", "Столы протёрты", "yes_no", { required: true })])],
};
const WIDE_DEFINITION = {
  description: "",
  sections: [section("s-wide", "Замеры", ["Камера 1", "Камера 2", "Камера 3", "Камера 4", "Витрина", "Морозильник"].map((title, index) => question(`q-w${index}`, title, "number")))],
};

/** Every text of a workbook, row by row, and the cells by their text. */
async function readWorkbook(file) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = workbook.worksheets[0];
  const rows = [];
  const cells = [];
  sheet.eachRow((row) => {
    const values = [];
    row.eachCell({ includeEmpty: false }, (cell) => {
      const text = cell.text == null ? "" : String(cell.text);
      values.push(text);
      cells.push({ text, value: cell.value, fill: cell.fill?.fgColor?.argb ?? "", address: cell.address });
    });
    rows.push(values);
  });
  return { sheet, rows, cells, text: rows.map((row) => row.join(" | ")).join("\n") };
}
const pdfText = (file) => execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
function pdfInfo(file) {
  const out = execFileSync("pdfinfo", [file], { encoding: "utf8" });
  const size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(out);
  return { pages: Number(/Pages:\s+(\d+)/.exec(out)?.[1] ?? 0), width: Number(size?.[1] ?? 0), height: Number(size?.[2] ?? 0) };
}
const pdfPicture = (file, name) => execFileSync("pdftoppm", ["-png", "-r", "70", "-f", "1", "-l", "1", "-singlefile", file, path.join(RAW, name.replace(/\.png$/, ""))]);
function qrText(buffer) {
  const png = PNG.sync.read(buffer);
  return jsQR(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height)?.data ?? "";
}
async function download(page, action, name) {
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), action()]);
  const target = path.join(RAW, name);
  await file.saveAs(target);
  return { file: target, suggested: file.suggestedFilename(), url: file.url() };
}

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  const org = (await db.query(`select o.id, o.name, o.timezone, o."subscriptionPlan", o."subscriptionEnd", o."trialEndsAt", o."createdAt", o."perLocationJournals" as points from "User" u join "Organization" o on o.id = u."organizationId" where u.email = $1`, [ADMIN])).rows[0];
  if (!org) throw new Error("demo organization is not seeded");
  const timeZone = org.timezone || "Europe/Moscow";
  const people = Object.fromEntries((await db.query(`select id, email, name, locale, "jobPositionId" as position, "telegramChatId" as chat from "User" where email = any($1)`, [[ADMIN, COOK]])).rows.map((row) => [row.email, row]));
  const trial = (await db.query(`select value from "PlatformSetting" where key = 'billing.trial'`)).rows[0];
  const FOREIGN_ORG = `org-reach-${STAMP}`;
  const made = { positions: [], buildings: [], tokens: [] };

  const dropJournals = async () => {
    const ids = `select id from "ChecklistTemplate" where kind = 'journal' and "organizationId" = any($1)`;
    await db.query(`delete from "ChecklistInspection" where "templateId" in (${ids})`, [[org.id, FOREIGN_ORG]]);
    await db.query(`delete from "ChecklistAssignment" where "templateId" in (${ids})`, [[org.id, FOREIGN_ORG]]);
    await db.query(`delete from "ChecklistTemplate" where kind = 'journal' and "organizationId" = any($1)`, [[org.id, FOREIGN_ORG]]);
  };
  const restore = async () => {
    for (const person of Object.values(people)) await db.query(`update "User" set locale = $2, "jobPositionId" = $3, "telegramChatId" = $4 where id = $1`, [person.id, person.locale, person.position, person.chat]);
    await db.query(`update "Organization" set "subscriptionPlan" = $2, "subscriptionEnd" = $3, "trialEndsAt" = $4, "createdAt" = $5, "perLocationJournals" = $6 where id = $1`, [org.id, org.subscriptionPlan, org.subscriptionEnd, org.trialEndsAt, org.createdAt, org.points]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [trial.value]);
    if (made.tokens.length) await db.query(`delete from "InspectorToken" where id = any($1)`, [made.tokens]);
    if (made.positions.length) await db.query(`delete from "JobPosition" where id = any($1)`, [made.positions]);
    if (made.buildings.length) await db.query(`delete from "Building" where id = any($1)`, [made.buildings]);
    await db.query(`delete from "Organization" where id = $1`, [FOREIGN_ORG]);
  };
  const journal = async (id) => (await db.query(`select id, title, definition, sheet, archived, version from "ChecklistTemplate" where id = $1`, [id])).rows[0];
  const stampOf = async (id) => (await db.query(`select "updatedAt" from "ChecklistInspection" where id = $1`, [id])).rows[0].updatedAt.toISOString();
  const audit = async (action, journalId) =>
    (await db.query(`select details from "AuditLog" where action = $1 and "organizationId" = $2 and details->>'journalId' = $3 order by "createdAt" desc limit 1`, [action, org.id, journalId])).rows[0];
  const position = async (name, order) => {
    const id = `pos-${STAMP}-${order}`;
    await db.query(`insert into "JobPosition" (id, "organizationId", "categoryKey", name, "sortOrder", "updatedAt") values ($1, $2, 'staff', $3, $4, now())`, [id, org.id, name, 900 + order]);
    made.positions.push(id);
    return id;
  };

  await dropJournals();
  const COOK_POSITION = `Повар горячего цеха ${STAMP}`;
  const CLEAN_POSITION = `Уборщик ${STAMP}`;
  const pCook = await position(COOK_POSITION, 1);
  const pClean = await position(CLEAN_POSITION, 2);
  await db.query(`update "User" set "jobPositionId" = $2, "telegramChatId" = $3 where id = $1`, [people[COOK].id, pCook, COOK_CHAT]);
  await db.query(`update "User" set "telegramChatId" = $2 where id = $1`, [people[ADMIN].id, OWNER_CHAT]);

  const executablePath = process.env.PW_CHROMIUM || (fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
  const browser = await chromium.launch({ executablePath });
  const desktop = { viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU", acceptDownloads: true };
  const context = await browser.newContext({ ...desktop, permissions: ["clipboard-read", "clipboard-write"] });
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
      // A page that answers 404 on purpose logs the failed document itself.
      if (message.type() === "error" && !/status of (400|402|403|404)/.test(message.text())) consoleErrors.push(`${who} ${where()}: ${message.text()}`);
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
  const builderSaved = async (target = page) => {
    await target.waitForTimeout(150);
    await target.waitForFunction(() => document.querySelector("[data-own-journal-builder]")?.getAttribute("data-save-status") === "saved", null, { timeout: 30000 });
  };

  try {
    await login(page, ADMIN);
    const { api, post } = apiOf(page);
    const create = async (title, form, definition, frequency = "") => {
      const made = await post("/api/journals/own", { title, sheet: { form, frequency }, start: { mode: "definition", definition } });
      if (made.status !== 201) throw new Error(`journal ${title}: ${made.status} ${JSON.stringify(made.body)}`);
      return made.body.id;
    };
    /** Saves the sheet's settings the way the constructor does: the whole journal with its version. */
    const patchSheet = async (id, patch, by = post) => {
      const row = await journal(id);
      return by(`/api/journals/own/${id}`, { title: row.title, definition: row.definition, sheet: { form: row.sheet.form, frequency: row.sheet.frequency ?? "", ...patch }, version: row.version }, "PATCH");
    };
    const record = async (by, journalId, answers) => {
      const draft = await by.post("/api/checklists/inspections", { templateId: journalId });
      if (draft.status !== 201 && draft.status !== 200) return { status: draft.status, id: null };
      const done = await by.post(`/api/checklists/inspections/${draft.body.id}`, { answers, evidence: {}, complete: true, updatedAt: await stampOf(draft.body.id) }, "PATCH");
      return { status: done.status, id: draft.body.id, error: done.body?.error };
    };
    /** A page of the cabinet that answers «не найдено»: the journal's page is not drawn. */
    const closed = async (target, url) => {
      await go(target, url);
      const text = flat(await target.locator("body").innerText());
      return { ok: (await target.locator("[data-own-journal-page]").count()) === 0 && /Такой страницы нет|404|не найден/i.test(text), text: text.slice(0, 120) };
    };

    const staff = await browser.newContext(desktop);
    const cook = await staff.newPage();
    watch(cook, "cook");
    await login(cook, COOK);
    const cookApi = apiOf(cook);
    const listed = async (by, id) => ((await by.api("/api/journals/own")).body?.journals ?? []).some((item) => item.id === id);

    // ================================================================ AC1: кто заполняет
    const TITLE_A = `Температура камеры ${STAMP}`;
    const idA = await create(TITLE_A, "rows", ROWS_DEFINITION, "2 раза в день");
    const urlA = `${BASE}/journals/own/${idA}`;
    await go(page, `${urlA}/edit`);
    await page.waitForSelector("[data-own-journal-builder]", { timeout: 60000 });
    const fillers = page.locator("[data-own-builder-fillers]");
    check("builder.fillers-default", flat(await fillers.innerText()) === "Заполняют: все с доступом", flat(await fillers.innerText()));
    check("builder.inspector-default-on", (await page.locator("[data-own-builder-inspector]").getAttribute("aria-checked")) === "true");
    await shot(page, "01-builder-settings.png", { clip: { x: 0, y: 0, width: 1600, height: 420 } });

    await fillers.click();
    const dialog = page.locator("[data-own-builder-fillers-dialog]");
    await dialog.waitFor();
    check("fillers.everyone-chosen", (await dialog.locator('[data-own-builder-fillers-mode="everyone"]').getAttribute("aria-checked")) === "true" && (await dialog.locator("[data-own-builder-fillers-list]").count()) === 0);
    await dialog.locator('[data-own-builder-fillers-mode="chosen"]').click();
    await dialog.locator("[data-own-builder-fillers-list]").waitFor();
    const offered = flat(await dialog.locator("[data-own-builder-fillers-list]").innerText());
    check("fillers.positions-offered", offered.includes(COOK_POSITION) && offered.includes(CLEAN_POSITION), offered);
    await dialog.locator(`[data-own-builder-filler="${pClean}"]`).click();
    await shot(page, "02-who-fills-dialog.png");
    await dialog.locator("[data-own-builder-fillers-done]").click();
    await dialog.waitFor({ state: "detached" });
    await builderSaved();
    check("fillers.saved", JSON.stringify((await journal(idA)).sheet.positionIds) === JSON.stringify([pClean]) && flat(await fillers.innerText()) === `Заполняют: ${CLEAN_POSITION}`, `${JSON.stringify((await journal(idA)).sheet)} · ${flat(await fillers.innerText())}`);
    const saveAudit = (await db.query(`select details from "AuditLog" where action = 'own_journal.edit' and "entityId" = $1 order by "createdAt" desc limit 1`, [idA])).rows[0];
    check("fillers.audit", saveAudit?.details?.positions === 1 && saveAudit.details.inspector === true, JSON.stringify(saveAudit?.details ?? null));

    await page.locator("[data-own-builder-undo]").click();
    await builderSaved();
    check("fillers.undo", (await journal(idA)).sheet.positionIds === undefined && flat(await fillers.innerText()) === "Заполняют: все с доступом", JSON.stringify((await journal(idA)).sheet));
    await page.locator("[data-own-builder-redo]").click();
    await builderSaved();
    check("fillers.redo", JSON.stringify((await journal(idA)).sheet.positionIds) === JSON.stringify([pClean]));
    await fillers.click();
    await dialog.waitFor();
    check("fillers.dialog-reopens-on-chosen", (await dialog.locator('[data-own-builder-fillers-mode="chosen"]').getAttribute("aria-checked")) === "true");
    await dialog.locator(`[data-own-builder-filler="${pCook}"]`).click();
    await dialog.locator("[data-own-builder-fillers-done]").click();
    await builderSaved();
    check("fillers.two-in-directory-order", JSON.stringify((await journal(idA)).sheet.positionIds) === JSON.stringify([pCook, pClean]) && flat(await fillers.innerText()) === "Заполняют: 2 должности", flat(await fillers.innerText()));
    await fillers.click();
    await dialog.locator(`[data-own-builder-filler="${pCook}"]`).click();
    await dialog.locator("[data-own-builder-fillers-done]").click();
    await builderSaved();

    // Тот, кто ведёт журналы, видит на странице журнала, кто заполняет.
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    const headA = flat(await page.locator("main").first().innerText());
    check("page.manager-sees-fillers", headA.includes(`Заполняют: ${CLEAN_POSITION}`) && headA.includes("Периодичность: 2 раза в день"), headA.slice(0, 220));

    // Сотрудник с другой должностью журнал не получает: ни списка, ни страницы, ни записи, ни файла.
    check("limit.cook-list-api", !(await listed(cookApi, idA)) && (await listed({ api }, idA)));
    await go(cook, `${BASE}/journals/own`);
    check("limit.cook-list-page", (await cook.locator(`[data-own-journal-card="${idA}"]`).count()) === 0);
    const cookPage = await closed(cook, urlA);
    check("limit.cook-page-404", cookPage.ok, cookPage.text);
    const cookDraft = await cookApi.post("/api/checklists/inspections", { templateId: idA });
    check("limit.cook-record-404", cookDraft.status === 404, `${cookDraft.status} ${cookDraft.body?.error}`);
    const cookFile = await cookApi.api(`/api/journals/own/${idA}/export?format=xlsx&month=${monthKeyIn(timeZone)}`);
    check("limit.cook-export-404", cookFile.status === 404, `${cookFile.status}`);
    const cookRead = await cookApi.api(`/api/journals/own/${idA}`);
    check("limit.cook-read-404", cookRead.status === 404, `${cookRead.status}`);
    const ownerRecord = await record({ post }, idA, { "q-temp": 4, "q-door": "yes", "q-note": "в норме" });
    check("limit.manager-not-limited", ownerRecord.status === 200, `${ownerRecord.status} ${ownerRecord.error ?? ""}`);

    // Расписание журнала: напоминание исключённому не уходит, в «сегодня» журнала у него нет.
    const due = clockTime(timeZone, 60);
    const schedule = await post("/api/checklists/assignments", { templateId: idA, targetKind: "user", targetId: people[COOK].id, frequency: "daily", dueTime: due, remindTelegram: true });
    const scheduleId = (await db.query(`select id from "ChecklistAssignment" where "templateId" = $1`, [idA])).rows[0]?.id;
    check("schedule.created", schedule.status < 300 && Boolean(scheduleId), `${schedule.status} ${JSON.stringify(schedule.body).slice(0, 160)}`);
    const dryOut = await cron("?dryRun=1");
    const plannedOut = (dryOut.body?.reminders ?? []).find((row) => row.assignmentId === scheduleId);
    check("limit.reminder-skips-excluded", dryOut.status === 200 && !(plannedOut?.recipients ?? []).some((person) => person.userId === people[COOK].id), JSON.stringify(plannedOut ?? { reminders: dryOut.body?.reminders?.length }));

    const allow = await patchSheet(idA, { positionIds: [pCook, pClean] });
    check("allow.patch", allow.status === 200 && JSON.stringify(allow.body?.positionIds) === JSON.stringify([pCook, pClean]), `${allow.status} ${JSON.stringify(allow.body)}`);
    const dryIn = await cron("?dryRun=1");
    const plannedIn = (dryIn.body?.reminders ?? []).find((row) => row.assignmentId === scheduleId);
    check("allow.reminder-planned", (plannedIn?.recipients ?? []).some((person) => person.userId === people[COOK].id), JSON.stringify(plannedIn ?? null));
    await go(cook, `${BASE}/journals/own`);
    const cardA = cook.locator(`[data-own-journal-card="${idA}"]`);
    check("allow.cook-list-with-today", (await cardA.count()) === 1 && (await cardA.locator("[data-own-journal-card-today]").count()) === 1, flat(await cardA.innerText().catch(() => "")));
    const cookOpen = await go(cook, urlA);
    await cook.waitForSelector("[data-own-journal-page]");
    const cookHead = flat(await cook.locator("main").first().innerText());
    check("allow.cook-page", cookOpen.status() === 200 && !cookHead.includes("Заполняют:"), cookHead.slice(0, 160));
    check("allow.cook-no-qr-button", (await cook.locator("[data-own-journal-qr]").count()) === 0 && (await cook.locator("[data-own-journal-download]").count()) === 1);
    const cookRecord = await record(cookApi, idA, { "q-temp": 5, "q-door": "yes", "q-note": "Oʻzbekcha gʻoʻza · English text · Ўзбекча қ ғ ҳ" });
    check("allow.cook-record", cookRecord.status === 200, `${cookRecord.status} ${cookRecord.error ?? ""}`);
    const cookDraftOpen = await cookApi.post("/api/checklists/inspections", { templateId: idA });

    // Должность убрали из «Кто заполняет»: исправить свою запись и дописать черновик уже нельзя.
    await patchSheet(idA, { positionIds: [pClean] });
    const stamp = await stampOf(cookRecord.id);
    const cookFix = await cookApi.post(`/api/journals/own/${idA}/records/${cookRecord.id}`, { answers: { "q-temp": 3, "q-door": "yes" }, evidence: {}, updatedAt: stamp }, "PATCH");
    check("limit.cook-correct-404", cookFix.status === 404, `${cookFix.status} ${cookFix.body?.error}`);
    const cookFinish = await cookApi.post(`/api/checklists/inspections/${cookDraftOpen.body?.id}`, { answers: { "q-temp": 4, "q-door": "yes" }, evidence: {}, complete: true, updatedAt: await stampOf(cookDraftOpen.body?.id) }, "PATCH");
    check("limit.cook-draft-404", cookDraftOpen.status === 201 && cookFinish.status === 404, `${cookDraftOpen.status} → ${cookFinish.status} ${cookFinish.body?.error}`);
    await db.query(`delete from "ChecklistInspection" where id = $1`, [cookDraftOpen.body?.id]);
    // Тот, кто ведёт журналы, исправляет запись сотрудника: на листе и в файлах появится «испр.».
    const ownerFix = await post(`/api/journals/own/${idA}/records/${cookRecord.id}`, { answers: { "q-temp": 3, "q-door": "yes", "q-note": "Oʻzbekcha gʻoʻza · English text · Ўзбекча қ ғ ҳ" }, evidence: {}, updatedAt: stamp }, "PATCH");
    check("manager.corrects", ownerFix.status === 200, `${ownerFix.status} ${ownerFix.body?.error ?? ""}`);
    const bad = await record({ post }, idA, { "q-temp": 9, "q-door": "no", "q-note": "вызвали мастера" });
    check("manager.violation-record", bad.status === 200, `${bad.status}`);

    // Должности больше нет в справочнике.
    const pGone = await position(`Временная ${STAMP}`, 3);
    await patchSheet(idA, { positionIds: [pCook, pGone] });
    await db.query(`delete from "JobPosition" where id = $1`, [pGone]);
    const partly = await patchSheet(idA, {});
    check("gone.dropped-on-save", partly.status === 200 && JSON.stringify((await journal(idA)).sheet.positionIds) === JSON.stringify([pCook]), JSON.stringify((await journal(idA)).sheet));
    const pGone2 = await position(`Временная вторая ${STAMP}`, 4);
    await patchSheet(idA, { positionIds: [pGone2] });
    await db.query(`delete from "JobPosition" where id = $1`, [pGone2]);
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    check("gone.manager-hint", (await page.locator("[data-own-journal-fillers-gone]").count()) === 1 && !flat(await page.locator("main").first().innerText()).includes("Заполняют:"), flat(await page.locator("[data-own-journal-fillers-gone]").innerText().catch(() => "")));
    await shot(page, "03-journal-positions-gone.png", { clip: { x: 0, y: 0, width: 1600, height: 520 } });
    const cookGone = await closed(cook, urlA);
    check("gone.cook-still-404", cookGone.ok && (await cookApi.api(`/api/journals/own/${idA}`)).status === 404, cookGone.text);
    await go(page, `${urlA}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    check("gone.builder-shows-everyone", flat(await fillers.innerText()) === "Заполняют: все с доступом");
    const cleared = await patchSheet(idA, {});
    check("gone.cleared-on-save", cleared.status === 200 && (await journal(idA)).sheet.positionIds === undefined && (await listed(cookApi, idA)), JSON.stringify((await journal(idA)).sheet));

    // Копия сохраняет «Кто заполняет» и «Показывать проверяющим».
    await patchSheet(idA, { positionIds: [pClean], inspector: false });
    const copy = await post("/api/journals/own", { title: `Копия камеры ${STAMP}`, start: { mode: "journal", journalId: idA } });
    const idLimited = copy.body?.id;
    const copied = await journal(idLimited);
    check("copy.keeps-settings", copy.status === 201 && JSON.stringify(copied.sheet.positionIds) === JSON.stringify([pClean]) && copied.sheet.inspector === false, JSON.stringify(copied?.sheet ?? copy.body));
    await patchSheet(idA, { positionIds: [pCook], inspector: true });
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    check("page.manager-sees-position", flat(await page.locator("main").first().innerText()).includes(`Заполняют: ${COOK_POSITION}`));

    // ================================================================ AC2–AC4: Excel и PDF
    const month = monthKeyIn(timeZone);
    await page.locator("[data-own-journal-download]").click();
    const excelItem = page.getByRole("menuitem", { name: "Excel", exact: true });
    await excelItem.waitFor();
    check("download.menu", (await page.getByRole("menuitem", { name: "PDF", exact: true }).count()) === 1);
    await shot(page, "04-download-menu.png", { clip: { x: 0, y: 0, width: 1600, height: 620 } });
    const xlsx = await download(page, () => excelItem.click(), "journal-rows.xlsx");
    const xlsxHead = await page.evaluate(async (target) => (await fetch(target)).headers.get("content-disposition"), `/api/journals/own/${idA}/export?format=xlsx&month=${month}`);
    check("xlsx.file", xlsx.url.includes(`format=xlsx&month=${month}`) && fs.statSync(xlsx.file).size > 3000 && String(xlsxHead).startsWith(`attachment; filename="zhurnal-${month}.xlsx"`) && decodeURIComponent(String(xlsxHead)).includes(`${TITLE_A} ${month}.xlsx`), `${xlsx.suggested} · ${fs.statSync(xlsx.file).size} байт · ${xlsxHead}`);
    const book = await readWorkbook(xlsx.file);
    fs.writeFileSync(path.join(RAW, "journal-rows.xlsx.txt"), `${book.text}\n`);
    check("xlsx.header", book.text.includes(org.name) && book.text.includes(TITLE_A) && book.text.includes("2 раза в день") && /Период/.test(book.text), book.text.slice(0, 260));
    check("xlsx.columns", ["№", "Дата и время", "Камера", "Действия", "Температура, °C", "Дверь закрыта", "Что сделали", "Итог, %", "Ответственный"].every((word) => book.text.includes(word)), book.rows.slice(3, 6).map((row) => row.join(" | ")).join(" / "));
    const violation = book.cells.find((cell) => cell.text === "9");
    const normal = book.cells.find((cell) => cell.text === "4");
    check("xlsx.values", ["вызвали мастера", "в норме", "Oʻzbekcha gʻoʻza · English text · Ўзбекча қ ғ ҳ", people[ADMIN].name, people[COOK].name].every((word) => book.text.includes(word)) && typeof violation?.value === "number", `${typeof violation?.value}`);
    check("xlsx.violation-tinted", violation?.fill === "FFFDE4E1" && normal?.fill !== "FFFDE4E1", `нарушение ${violation?.fill || "—"}, норма ${normal?.fill || "—"}`);
    check("xlsx.corrections", /испр\./.test(book.text) && book.text.includes("Исправления"), book.text.split("\n").slice(-4).join(" / "));
    check("xlsx.portrait", book.sheet.pageSetup.orientation !== "landscape" && book.sheet.pageSetup.paperSize === 9, `${book.sheet.pageSetup.orientation} · бумага ${book.sheet.pageSetup.paperSize}`);

    await page.locator("[data-own-journal-download]").click();
    const pdfItem = page.getByRole("menuitem", { name: "PDF", exact: true });
    await pdfItem.waitFor();
    const pdf = await download(page, () => pdfItem.click(), "journal-rows.pdf");
    const text = pdfText(pdf.file);
    fs.writeFileSync(path.join(RAW, "journal-rows.pdf.txt"), text);
    const info = pdfInfo(pdf.file);
    check("pdf.file", pdf.url.includes(`format=pdf&month=${month}`) && fs.readFileSync(pdf.file).subarray(0, 5).toString() === "%PDF-" && info.pages >= 1, `${pdf.suggested} · стр. ${info.pages} · ${info.width}×${info.height}`);
    // Длинное название организации в шапке переносится на вторую строку: сверяем по словам.
    check("pdf.header", text.includes("СИСТЕМА ХАССП") && org.name.split(/\s+/).every((word) => text.includes(word)) && text.toLocaleUpperCase("ru-RU").includes(TITLE_A.toLocaleUpperCase("ru-RU")) && text.includes("2 раза в день") && /Начат/i.test(text), flat(text).slice(0, 260));
    check("pdf.table", ["Температура, °C", "Дверь закрыта", "Что сделали", "Итог, %", "Ответственный", "вызвали мастера", "в норме"].every((word) => flat(text).includes(word)), flat(text).slice(260, 560));
    check("pdf.letters", flat(text).includes("Oʻzbekcha gʻoʻza") && flat(text).includes("English text") && flat(text).includes("Ўзбекча қ ғ ҳ"), flat(text).match(/O.zbekcha[^|]{0,60}/)?.[0] ?? "");
    check("pdf.corrections-and-pages", /испр\./.test(text) && text.includes("Исправления") && new RegExp(`стр\\.\\s*1\\s*из\\s*${info.pages}`, "i").test(flat(text)), flat(text).slice(-200));
    check("pdf.portrait-a4", Math.round(info.width) === 595 && Math.round(info.height) === 842, `${info.width}×${info.height}`);
    pdfPicture(pdf.file, "05-pdf-rows.png");

    // Прошлый месяц: кнопка отдаёт файл месяца, который на экране; записей в нём нет.
    const before = shiftMonth(month, -1);
    await go(page, `${urlA}?month=${before}`);
    await page.waitForSelector("[data-own-journal-page]");
    await page.locator("[data-own-journal-download]").click();
    const emptyFile = await download(page, () => page.getByRole("menuitem", { name: "Excel", exact: true }).click(), "journal-rows-empty.xlsx");
    const emptyBook = await readWorkbook(emptyFile.file);
    check("xlsx.month-on-screen", emptyFile.url.includes(`month=${before}`) && emptyBook.text.includes("За этот месяц записей нет") && !emptyBook.text.includes("вызвали мастера"), emptyBook.text.split("\n").slice(-2).join(" / "));

    // «По дням месяца» и широкий журнал — альбомные.
    const TITLE_DAYS = `Уборка зала ${STAMP}`;
    const idDays = await create(TITLE_DAYS, "days", DAYS_DEFINITION, "каждый день");
    check("days.record", (await record({ post }, idDays, { "q-floor": "yes", "q-tables": "no" })).status === 200);
    const idWide = await create(`Замеры по камерам ${STAMP}`, "rows", WIDE_DEFINITION);
    check("wide.record", (await record({ post }, idWide, Object.fromEntries(WIDE_DEFINITION.sections[0].categories[0].questions.map((item, index) => [item.id, index + 1])))).status === 200);
    await go(page, `${BASE}/journals/own/${idDays}`);
    await page.waitForSelector("[data-own-journal-page]");
    await page.locator("[data-own-journal-download]").click();
    const daysPdf = await download(page, () => page.getByRole("menuitem", { name: "PDF", exact: true }).click(), "journal-days.pdf");
    const daysInfo = pdfInfo(daysPdf.file);
    const daysText = flat(pdfText(daysPdf.file));
    check("pdf.days-landscape", daysInfo.width > daysInfo.height && daysText.includes("Пол вымыт") && daysText.includes("Столы протёрты") && daysText.includes("Ответственный") && / 30( |$)/.test(daysText), `${daysInfo.width}×${daysInfo.height} · ${daysText.slice(0, 200)}`);
    pdfPicture(daysPdf.file, "06-pdf-days.png");
    await page.locator("[data-own-journal-download]").click();
    const daysXlsx = await download(page, () => page.getByRole("menuitem", { name: "Excel", exact: true }).click(), "journal-days.xlsx");
    const daysBook = await readWorkbook(daysXlsx.file);
    check("xlsx.days", daysBook.sheet.pageSetup.orientation === "landscape" && ["Критерий", "Пол вымыт", "Столы протёрты", "Итог, %", "Ответственный"].every((word) => daysBook.text.includes(word)) && daysBook.rows.some((row) => row.includes("1") && row.includes("15") && row.includes("28")), daysBook.rows.slice(4, 9).map((row) => row.slice(0, 6).join(" | ")).join(" / "));
    const wide = await page.evaluate(async (target) => {
      const response = await fetch(target);
      return { status: response.status, bytes: Array.from(new Uint8Array(await response.arrayBuffer())) };
    }, `/api/journals/own/${idWide}/export?format=pdf&month=${month}`);
    fs.writeFileSync(path.join(RAW, "journal-wide.pdf"), Buffer.from(wide.bytes));
    const wideInfo = pdfInfo(path.join(RAW, "journal-wide.pdf"));
    check("pdf.wide-landscape", wide.status === 200 && wideInfo.width > wideInfo.height, `${wideInfo.width}×${wideInfo.height}`);

    const badFormat = await api(`/api/journals/own/${idA}/export?format=doc&month=${month}`);
    const badMonth = await api(`/api/journals/own/${idA}/export?format=pdf&month=2026-13`);
    const noMonth = await api(`/api/journals/own/${idA}/export?format=pdf`);
    const unknown = await api(`/api/journals/own/nope-${STAMP}/export?format=pdf&month=${month}`);
    check("export.errors", badFormat.status === 400 && badMonth.status === 400 && noMonth.status === 400 && unknown.status === 404, `${badFormat.status} ${badMonth.status} ${noMonth.status} ${unknown.status}`);
    const cookXlsx = await cookApi.api(`/api/journals/own/${idDays}/export?format=xlsx&month=${month}`);
    const cookPdf = await cookApi.api(`/api/journals/own/${idDays}/export?format=pdf&month=${month}`);
    check("export.reader-allowed", cookXlsx.status === 200 && cookXlsx.type.includes("spreadsheetml") && cookPdf.status === 200 && cookPdf.type.includes("application/pdf"), `${cookXlsx.status} ${cookXlsx.type} · ${cookPdf.status} ${cookPdf.type}`);

    // ================================================================ AC5: «Пришла проверка»
    const today = new Date().toISOString().slice(0, 10);
    const link = await post("/api/settings/inspector-tokens", { label: `Проверка ${STAMP}`, periodFrom: `${before}-01`, periodTo: today, ttlHours: 2 });
    check("inspector.link", link.status === 200 && Boolean(link.body?.rawToken), `${link.status}`);
    made.tokens.push(link.body.token.id);
    const portal = `${BASE}/inspector/${link.body.rawToken}`;
    const guest = await browser.newContext({ ...desktop });
    const inspector = await guest.newPage();
    watch(inspector, "inspector");
    await go(inspector, portal);
    const group = inspector.locator('[data-group="own"]');
    const groupText = flat(await group.innerText().catch(() => ""));
    check("inspector.group", (await group.count()) === 1 && groupText.startsWith("Свои журналы организации") && groupText.includes(TITLE_A) && groupText.includes(TITLE_DAYS), groupText.slice(0, 260));
    const rowA = inspector.locator(`[data-journal="own/${idA}"]`);
    const rowText = flat(await rowA.innerText());
    check("inspector.row-counts", /3 (записи|запис)/.test(rowText) || rowText.includes("записей: 3") || /\b3\b/.test(rowText.replace(TITLE_A, "")), rowText);
    check("inspector.hidden-copy-not-listed", (await inspector.locator(`[data-journal="own/${idLimited}"]`).count()) === 0);
    const totals = flat(await inspector.locator("[data-totals]").innerText());
    const totalEntries = Number(/записей: (\d+)/.exec(totals)?.[1] ?? -1);
    check("inspector.totals-include", totalEntries >= 5, totals);
    await group.scrollIntoViewIfNeeded();
    await shot(inspector, "07-inspector-list.png");

    await rowA.click();
    await inspector.waitForURL(new RegExp(`/own/${idA}`));
    await inspector.waitForSelector("[data-own-journal-month]");
    const months = await inspector.locator("[data-own-journal-month]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-journal-month")));
    const sheetText = flat(await inspector.locator("[data-own-journal-month]").first().innerText());
    check("inspector.sheet", (await inspector.locator("[data-journal-title]").innerText()).includes(TITLE_A) && months.join(",") === month && (await inspector.locator("[data-own-sheet-row]").count()) === 3 && sheetText.includes("вызвали мастера"), `${months.join(",")} · строк ${await inspector.locator("[data-own-sheet-row]").count()}`);
    check(
      "inspector.read-only",
      (await inspector.locator("[data-own-sheet-entry], [data-own-sheet-edit], [data-own-sheet-add], [data-own-journal-fill-open], [data-own-journal-edit], [data-own-journal-qr]").count()) === 0 &&
        (await inspector.locator("[data-own-journal-month] input, [data-own-journal-month] textarea, [data-own-journal-month] button").count()) === 0,
    );
    check("inspector.period-picker", (await inspector.locator("[data-period-picker]").count()) === 1 && flat(await inspector.locator("[data-own-journal-summary]").innerText()).length > 0, flat(await inspector.locator("[data-own-journal-summary]").innerText()));
    await shot(inspector, "08-inspector-journal.png", { fullPage: true });
    const monthPdf = await download(inspector, () => inspector.locator("[data-own-journal-pdf]").first().click(), "inspector-month.pdf");
    const monthText = flat(pdfText(monthPdf.file));
    const monthHead = await inspector.evaluate(async (target) => (await fetch(target)).headers.get("content-disposition"), new URL(monthPdf.url).pathname + new URL(monthPdf.url).search);
    check("inspector.month-pdf", monthText.includes("СИСТЕМА ХАССП") && monthText.includes("вызвали мастера") && new URL(monthPdf.url).searchParams.get("month") === month && String(monthHead).startsWith(`attachment; filename="zhurnal-${month}.pdf"`), `${monthHead} · ${monthText.slice(0, 120)}`);
    const viewLog = await audit("inspector.view", idA);
    const fileLog = await audit("inspector.download", idA);
    check("inspector.logged", viewLog?.details?.kind === "own_journal_page" && fileLog?.details?.kind === "own_journal_pdf", JSON.stringify([viewLog?.details ?? null, fileLog?.details ?? null]));

    await go(inspector, portal);
    const summary = await download(inspector, () => inspector.locator("[data-summary-pdf]").first().click(), "inspector-summary.pdf");
    const summaryText = flat(pdfText(summary.file));
    check("inspector.summary-pdf", summaryText.includes("Свои журналы организации") && summaryText.includes(TITLE_A), summaryText.match(/Свои журналы организации.{0,160}/)?.[0] ?? summaryText.slice(0, 160));

    // «Показывать проверяющим» выключают в конструкторе.
    await go(page, `${urlA}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    await page.locator("[data-own-builder-inspector]").click();
    await builderSaved();
    check("inspector.switch-off-saved", (await journal(idA)).sheet.inspector === false && (await page.locator("[data-own-builder-inspector]").getAttribute("aria-checked")) === "false");
    await shot(page, "09-builder-inspector-off.png", { clip: { x: 0, y: 0, width: 1600, height: 420 } });
    await go(inspector, portal);
    const hiddenPage = await go(inspector, `${portal}/own/${idA}`);
    const hiddenPdf = await inspector.evaluate(async (target) => (await fetch(target)).status, `/api/inspector/${link.body.rawToken}/own/${idA}/pdf?month=${month}`);
    await go(inspector, portal);
    check("inspector.hidden", (await inspector.locator(`[data-journal="own/${idA}"]`).count()) === 0 && (await inspector.locator(`[data-journal="own/${idDays}"]`).count()) === 1 && hiddenPage.status() === 404 && hiddenPdf === 404, `страница ${hiddenPage.status()}, PDF ${hiddenPdf}`);
    await page.locator("[data-own-builder-undo]").click();
    await builderSaved();
    check("inspector.switch-undo", (await journal(idA)).sheet.inspector === true);

    // Архив, чужая организация, несуществующий журнал, плохой месяц.
    const archived = await api(`/api/journals/own/${idDays}`, { method: "DELETE" });
    const archivedPage = await go(inspector, `${portal}/own/${idDays}`);
    await go(inspector, portal);
    check("inspector.archived", archived.status === 200 && archivedPage.status() === 404 && (await inspector.locator(`[data-journal="own/${idDays}"]`).count()) === 0, `${archived.status} → ${archivedPage.status()}`);
    await db.query(`insert into "Organization" (id, name, type, "updatedAt") values ($1, $2, 'restaurant', now())`, [FOREIGN_ORG, `Чужая организация ${STAMP}`]);
    const foreignId = `oj-foreign-${STAMP}`;
    await db.query(`insert into "ChecklistTemplate" (id, "organizationId", title, definition, kind, sheet, "updatedAt") values ($1, $2, $3, $4::jsonb, 'journal', $5::jsonb, now())`, [foreignId, FOREIGN_ORG, "Чужой журнал", JSON.stringify(ROWS_DEFINITION), JSON.stringify({ form: "rows", frequency: "", buildingIds: [] })]);
    const foreignPage = await go(inspector, `${portal}/own/${foreignId}`);
    const nonePage = await go(inspector, `${portal}/own/nope-${STAMP}`);
    await go(inspector, portal);
    const pdfBadMonth = await inspector.evaluate(async (target) => (await fetch(target)).status, `/api/inspector/${link.body.rawToken}/own/${idA}/pdf?month=2026-13`);
    const pdfForeign = await inspector.evaluate(async (target) => (await fetch(target)).status, `/api/inspector/${link.body.rawToken}/own/${foreignId}/pdf?month=${month}`);
    const pdfBadToken = await inspector.evaluate(async (target) => (await fetch(target)).status, `/api/inspector/nope-${STAMP}/own/${idA}/pdf?month=${month}`);
    check("inspector.foreign-404", foreignPage.status() === 404 && nonePage.status() === 404 && pdfForeign === 404 && pdfBadMonth === 400 && pdfBadToken === 404, `чужой ${foreignPage.status()}, нет такого ${nonePage.status()}, PDF чужого ${pdfForeign}, месяц ${pdfBadMonth}, ссылка ${pdfBadToken}`);
    const ownerForeign = await api(`/api/journals/own/${foreignId}/export?format=pdf&month=${month}`);
    check("export.foreign-404", ownerForeign.status === 404, `${ownerForeign.status}`);

    // ================================================================ AC6: QR-код
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    await page.locator('[data-own-journal-qr="open"]').click();
    const qr = page.locator("[data-own-journal-qr-dialog]");
    await qr.locator('[data-own-journal-qr-code="site"]').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("[data-own-journal-qr-code]")?.naturalWidth > 0);
    const fillUrl = `${BASE}/journals/own/${idA}?fill=1`;
    const shownLink = flat(await qr.locator("[data-own-journal-qr-link]").innerText());
    check("qr.window", shownLink === fillUrl && flat(await qr.innerText()).includes("QR-код журнала"), shownLink);
    const qrFits = await qr.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const out = [...node.querySelectorAll("button, a, img, p, h2")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5);
      });
      const row = (name) => node.querySelector(name).getBoundingClientRect().top;
      return { out: out.length, oneRow: Math.abs(row("[data-own-journal-qr-print]") - row("[data-own-journal-qr-download]")) < 1, width: Math.round(box.width) };
    });
    check("qr.window-fits", qrFits.out === 0 && qrFits.oneRow && qrFits.width <= 440, JSON.stringify(qrFits));
    await shot(page, "10-qr-window.png");
    const png = await download(page, () => qr.locator("[data-own-journal-qr-download]").click(), "qr-site.png");
    const decoded = qrText(fs.readFileSync(png.file));
    check("qr.png-opens-fill", decoded === fillUrl && png.suggested.endsWith(".png"), `${png.suggested} → ${decoded}`);
    await qr.locator("[data-own-journal-qr-copy]").click();
    await page.waitForTimeout(300);
    check("qr.copy-link", (await page.evaluate(() => navigator.clipboard.readText())) === fillUrl);
    const [poster] = await Promise.all([page.waitForEvent("popup"), qr.locator("[data-own-journal-qr-print]").click()]);
    await poster.waitForLoadState("domcontentloaded").catch(() => undefined);
    await poster.waitForFunction(() => document.querySelector("img")?.naturalWidth > 0);
    const posterText = { title: flat(await poster.locator("h1").innerText()), line: flat(await poster.locator("p").innerText()), images: await poster.locator("img").count() };
    check("qr.poster", posterText.title === TITLE_A && posterText.line === "Наведите камеру телефона на код, чтобы заполнить журнал" && posterText.images === 1, JSON.stringify(posterText));
    await poster.setViewportSize({ width: 720, height: 900 });
    await poster.screenshot({ path: path.join(RAW, "11-qr-poster.png") });
    await poster.close();

    // ================================================================ AC7: Telegram
    await qr.locator('[data-own-journal-qr-tab="telegram"]').click();
    await qr.locator('[data-own-journal-qr-code="telegram"]').waitFor();
    const tgUrl = `https://t.me/${BOT}?start=oj_${idA}`;
    const tgLink = flat(await qr.locator("[data-own-journal-qr-link]").innerText());
    const tgPng = await download(page, () => qr.locator("[data-own-journal-qr-download]").click(), "qr-telegram.png");
    check("telegram.window", tgLink === tgUrl && qrText(fs.readFileSync(tgPng.file)) === tgUrl && flat(await qr.innerText()).includes("бота в Telegram"), `${tgLink} → ${qrText(fs.readFileSync(tgPng.file))}`);
    await shot(page, "12-qr-telegram.png");
    await page.keyboard.press("Escape");
    const cookQr = await cookApi.api(`/api/journals/own/${idA}/qr`);
    check("qr.manager-only", cookQr.status === 403, `${cookQr.status}`);

    await api(`/api/journals/own/${idDays}`, { method: "DELETE" }).catch(() => undefined);
    const cases = [
      { name: "cook-own", chatId: Number(COOK_CHAT), text: `/start oj_${idA}` },
      { name: "cook-other-position", chatId: Number(COOK_CHAT), text: `/start oj_${idLimited}` },
      { name: "cook-archived", chatId: Number(COOK_CHAT), text: `/start oj_${idDays}` },
      { name: "cook-missing", chatId: Number(COOK_CHAT), text: `/start oj_nope${STAMP}` },
      { name: "cook-foreign", chatId: Number(COOK_CHAT), text: `/start oj_${foreignId}` },
      { name: "manager-not-limited", chatId: Number(OWNER_CHAT), text: `/start oj_${idLimited}` },
      { name: "unlinked", chatId: 990000077, text: `/start oj_${idA}` },
      { name: "unlinked-invite", chatId: 990000077, text: `/start inv_${STAMP}` },
      { name: "cook-unknown-payload", chatId: Number(COOK_CHAT), text: `/start whatever${STAMP}` },
    ];
    const botOut = execFileSync("node", ["--import", "tsx", path.join(RAW, "bot-start.ts"), JSON.stringify(cases)], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: DB, MINI_APP_BASE_URL: `${BASE}/mini`, TELEGRAM_BOT_USERNAME: BOT },
    });
    const bot = Object.fromEntries(JSON.parse(botOut.trim().split("\n").pop()).map((item) => [item.name, item.calls]));
    fs.writeFileSync(path.join(RAW, "bot-start.json"), `${JSON.stringify(bot, null, 2)}\n`);
    const NOT_FOUND = "Журнал не найден. Возможно, его убрали в архив или его ведут другие сотрудники.";
    const opened = bot["cook-own"]?.[0];
    check("telegram.open-button", bot["cook-own"]?.length === 1 && opened.text === `Журнал «${TITLE_A}». Нажмите кнопку ниже, чтобы внести запись.` && opened.button === "Открыть журнал" && decodeURIComponent(opened.url).includes(`/journals/own/${idA}?fill=1`), JSON.stringify(opened ?? null));
    check("telegram.not-theirs", ["cook-other-position", "cook-archived", "cook-missing", "cook-foreign"].every((name) => bot[name]?.length === 1 && bot[name][0].text === NOT_FOUND && bot[name][0].url === ""), JSON.stringify(Object.fromEntries(["cook-other-position", "cook-archived", "cook-missing", "cook-foreign"].map((name) => [name, bot[name]?.[0]?.text?.slice(0, 20)]))));
    check("telegram.manager-not-limited", bot["manager-not-limited"]?.[0]?.button === "Открыть журнал" && decodeURIComponent(bot["manager-not-limited"][0].url).includes(`/journals/own/${idLimited}?fill=1`), JSON.stringify(bot["manager-not-limited"]?.[0] ?? null));
    check("telegram.unlinked-hint", bot.unlinked?.length === 1 && bot.unlinked[0].text.includes("ещё не привязан") && bot.unlinked[0].url === "", bot.unlinked?.[0]?.text.slice(0, 120));
    check(
      "telegram.other-payloads-as-before",
      bot["unlinked-invite"]?.length === 1 && bot["cook-unknown-payload"]?.length === 1 && ![bot["unlinked-invite"][0].text, bot["cook-unknown-payload"][0].text].some((message) => message === NOT_FOUND || message.startsWith("Журнал «")),
      `${bot["unlinked-invite"]?.[0]?.text.slice(0, 80)} / ${bot["cook-unknown-payload"]?.[0]?.text.slice(0, 80)}`,
    );
    await post(`/api/journals/own/${idDays}/restore`, {});

    // Без входа: на вход и обратно к окну записи.
    const anon = await browser.newContext(desktop);
    const visitor = await anon.newPage();
    watch(visitor, "visitor");
    await go(visitor, fillUrl);
    const loginUrl = new URL(visitor.url());
    check("qr.anonymous-to-sign-in", loginUrl.pathname === "/login" && loginUrl.searchParams.get("next") === `/journals/own/${idA}?fill=1`, visitor.url());
    await signInHere(visitor, COOK);
    await visitor.waitForSelector('[data-own-journal-fill="new"]', { timeout: 60000 });
    check("qr.back-to-fill-window", new URL(visitor.url()).pathname === `/journals/own/${idA}` && flat(await visitor.locator("[data-own-journal-fill]").innerText()).includes(TITLE_A), visitor.url());
    await visitor.waitForSelector("[data-own-journal-fill-save]:not([disabled])", { timeout: 60000 }).catch(() => {});
    await shot(visitor, "13-after-sign-in-fill.png");
    const plain = await browser.newContext(desktop);
    const stranger = await plain.newPage();
    await go(stranger, `${BASE}/journals/own/${idA}`);
    check("qr.no-fill-no-next", new URL(stranger.url()).pathname === "/login" && !new URL(stranger.url()).searchParams.get("next"), stranger.url());
    await plain.close();
    await anon.close();

    // ================================================================ AC8: вид — тёмная тема, телефон, английский
    await useTheme(page, "dark");
    await go(page, `${urlA}/edit`);
    await page.waitForSelector("[data-own-journal-builder]");
    await fillers.click();
    await dialog.waitFor();
    await shot(page, "14-who-fills-dark.png");
    await page.keyboard.press("Escape");
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    await page.locator('[data-own-journal-qr="open"]').click();
    await qr.locator("[data-own-journal-qr-code]").waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("[data-own-journal-qr-code]")?.naturalWidth > 0);
    await shot(page, "15-qr-dark.png");
    await page.keyboard.press("Escape");
    await page.locator("[data-own-journal-download]").click();
    await page.getByRole("menuitem", { name: "Excel", exact: true }).waitFor();
    await shot(page, "16-journal-dark.png", { clip: { x: 0, y: 0, width: 1600, height: 620 } });
    await page.keyboard.press("Escape");
    await useTheme(page, "light");

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ru-RU", storageState: await context.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, "phone");
    await go(mobile, urlA);
    await mobile.waitForSelector("[data-own-journal-page]");
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("phone.no-sideways-scroll", overflow <= 1, `${overflow}px`);
    await shot(mobile, "17-phone-journal.png");
    await mobile.locator("[data-own-journal-download]").tap();
    await mobile.getByText("Excel", { exact: true }).waitFor();
    await shot(mobile, "18-phone-download.png");
    await mobile.keyboard.press("Escape");
    await mobile.mouse.click(10, 10);
    await mobile.waitForTimeout(400);
    await mobile.locator('[data-own-journal-qr="open"]').tap();
    await mobile.locator("[data-own-journal-qr-code]").waitFor({ timeout: 30000 });
    await mobile.waitForFunction(() => document.querySelector("[data-own-journal-qr-code]")?.naturalWidth > 0);
    const qrBox = await mobile.locator("[data-own-journal-qr-dialog]").boundingBox();
    check("phone.qr-fits", Boolean(qrBox) && qrBox.x >= 0 && qrBox.x + qrBox.width <= 391, JSON.stringify(qrBox));
    await shot(mobile, "19-phone-qr.png");
    await phone.close();

    await db.query(`update "User" set locale = 'en' where id = $1`, [people[ADMIN].id]);
    const english = await browser.newContext({ ...desktop, locale: "en-GB" });
    const en = await english.newPage();
    watch(en, "english");
    await login(en, ADMIN);
    await go(en, `${urlA}/edit`);
    await en.waitForSelector("[data-own-journal-builder]");
    const enBar = flat(await en.locator("[data-own-journal-builder]").innerText());
    check("english.builder", enBar.includes(`Filled in by: ${COOK_POSITION}`) && enBar.includes("Show to inspectors"), enBar.slice(0, 260));
    await go(en, urlA);
    await en.waitForSelector("[data-own-journal-page]");
    const enPage = flat(await en.locator("main").first().innerText());
    check("english.page", enPage.includes(`Filled in by: ${COOK_POSITION}`) && enPage.includes("Download"), enPage.slice(0, 200));
    await en.locator('[data-own-journal-qr="open"]').click();
    await en.locator("[data-own-journal-qr-code]").waitFor({ timeout: 30000 });
    const enQr = flat(await en.locator("[data-own-journal-qr-dialog]").innerText());
    const enCopy = await en.locator("[data-own-journal-qr-copy]").getAttribute("aria-label");
    check("english.qr", ["Journal QR code", "Print", "Download PNG", "To the site", "To Telegram"].every((word) => enQr.includes(word)) && enCopy === "Copy link", `${enQr.slice(0, 260)} · ${enCopy}`);
    await shot(en, "20-english-qr.png");
    const enFile = await en.evaluate(async (target) => {
      const response = await fetch(target);
      return { status: response.status, bytes: Array.from(new Uint8Array(await response.arrayBuffer())) };
    }, `/api/journals/own/${idA}/export?format=pdf&month=${month}`);
    fs.writeFileSync(path.join(RAW, "journal-rows-en.pdf"), Buffer.from(enFile.bytes));
    const enText = flat(pdfText(path.join(RAW, "journal-rows-en.pdf")));
    check("english.pdf", enFile.status === 200 && enText.includes("Responsible") && enText.includes("вызвали мастера"), enText.slice(0, 200));
    await english.close();
    await db.query(`update "User" set locale = $2 where id = $1`, [people[ADMIN].id, people[ADMIN].locale]);

    // ================================================================ бесплатный тариф
    // Страница журнала открыта на платном тарифе, тариф сменился: «QR-код» открывает окно тарифа.
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    await db.query(`update "Organization" set "subscriptionPlan" = 'free', "subscriptionEnd" = null, "trialEndsAt" = null, "createdAt" = now() - interval '120 days' where id = $1`, [org.id]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [JSON.stringify({ ...JSON.parse(trial.value), launchedAt: "2026-01-01T00:00:00.000Z" })]);
    let locked = null;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      locked = await api("/api/journals/own");
      if (locked.body?.unlocked === false) break;
      await page.waitForTimeout(1500);
    }
    check("free.feature-off", locked.body?.unlocked === false);
    const freeXlsx = await api(`/api/journals/own/${idA}/export?format=xlsx&month=${month}`);
    const freePdf = await api(`/api/journals/own/${idA}/export?format=pdf&month=${month}`);
    check("free.export-works", freeXlsx.status === 200 && freePdf.status === 200, `${freeXlsx.status} ${freePdf.status}`);
    const freeQr = await api(`/api/journals/own/${idA}/qr`);
    check("free.qr-402", freeQr.status === 402 && freeQr.body?.code === "billing_feature_locked", `${freeQr.status} ${freeQr.body?.code}`);
    const freeSettings = await patchSheet(idA, { positionIds: [] });
    check("free.settings-402", freeSettings.status === 402 && JSON.stringify((await journal(idA)).sheet.positionIds) === JSON.stringify([pCook]), `${freeSettings.status}`);
    await page.locator('[data-own-journal-qr="open"]').click();
    await page.waitForSelector("[data-own-journal-paywall]", { timeout: 30000 });
    await page.waitForSelector("[data-own-journal-qr-dialog]", { state: "detached", timeout: 15000 });
    check("free.qr-opens-paywall", (await page.locator("[data-own-journal-qr-code]").count()) === 0);
    await shot(page, "21-free-qr-paywall.png");
    await page.keyboard.press("Escape");
    await go(page, urlA);
    await page.waitForSelector("[data-own-journal-page]");
    check("free.download-offered", (await page.locator("[data-own-journal-download]").count()) === 1 && (await page.locator('[data-own-journal-qr="locked"]').count()) === 1);
    await go(inspector, portal);
    check("free.inspector-still-reads", (await inspector.locator(`[data-journal="own/${idA}"]`).count()) === 1 && (await go(inspector, `${portal}/own/${idA}`)).status() === 200);
    check("free.limit-still-holds", (await cookApi.api(`/api/journals/own/${idLimited}`)).status === 404);
    await db.query(`update "Organization" set "subscriptionPlan" = $2, "subscriptionEnd" = $3, "trialEndsAt" = $4, "createdAt" = $5 where id = $1`, [org.id, org.subscriptionPlan, org.subscriptionEnd, org.trialEndsAt, org.createdAt]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [trial.value]);

    // ================================================================ ссылка проверяющего на один объект
    const b1 = `bld-${STAMP}-1`;
    const b2 = `bld-${STAMP}-2`;
    for (const [id, name] of [[b1, `Кафе на Мира ${STAMP}`], [b2, `Кафе на Ленина ${STAMP}`]]) {
      await db.query(`insert into "Building" (id, "organizationId", name, "updatedAt") values ($1, $2, $3, now())`, [id, org.id, name]);
      made.buildings.push(id);
    }
    // Объекты у организации включаются настройкой «журналы по объектам» и двумя объектами.
    await db.query(`update "Organization" set "perLocationJournals" = true where id = $1`, [org.id]);
    await db.query(`update "ChecklistTemplate" set sheet = jsonb_set(sheet, '{buildingIds}', $2::jsonb) where id = $1`, [idA, JSON.stringify([b1])]);
    await db.query(`update "ChecklistTemplate" set sheet = jsonb_set(sheet, '{buildingIds}', $2::jsonb) where id = $1`, [idWide, JSON.stringify([b2])]);
    const pointLink = await post("/api/settings/inspector-tokens", { label: `Объект ${STAMP}`, periodFrom: `${before}-01`, periodTo: today, ttlHours: 2, buildingId: b1 });
    check("point.link", pointLink.status === 200 && pointLink.body?.token?.buildingId === b1, `${pointLink.status} ${JSON.stringify(pointLink.body?.token ?? pointLink.body)}`);
    if (pointLink.body?.token?.id) made.tokens.push(pointLink.body.token.id);
    const pointPortal = `${BASE}/inspector/${pointLink.body?.rawToken}`;
    await go(inspector, pointPortal);
    const pointRows = await inspector.locator('[data-group="own"] [data-journal]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-journal")));
    const otherPoint = await go(inspector, `${pointPortal}/own/${idWide}`);
    const ownPoint = await go(inspector, `${pointPortal}/own/${idA}`);
    const allPoints = await go(inspector, `${pointPortal}/own/${idDays}`);
    check(
      "point.own-and-common-only",
      pointRows.includes(`own/${idA}`) && pointRows.includes(`own/${idDays}`) && !pointRows.includes(`own/${idWide}`) && otherPoint.status() === 404 && ownPoint.status() === 200 && allPoints.status() === 200,
      `${pointRows.length} журнала в описи · журнал другого объекта ${otherPoint.status()}`,
    );
    await guest.close();
    await staff.close();

    // The sign-in page of the dev server warns about its own inline script; not this change.
    const noise = consoleErrors.filter((line) => !/^\S+ \/login:/.test(line) && !/Encountered a script tag while rendering React component|favicon/.test(line));
    check("console.clean", noise.length === 0, noise.slice(0, 6).join(" | "));
  } catch (error) {
    await shot(page, "failure.png").catch(() => undefined);
    console.error("screen:", flat(await page.locator("[role=dialog]").last().innerText().catch(() => "no dialog")).slice(0, 400));
    throw error;
  } finally {
    await dropJournals().catch((error) => console.error("cleanup failed", error));
    await restore().catch((error) => console.error("restore failed", error));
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
