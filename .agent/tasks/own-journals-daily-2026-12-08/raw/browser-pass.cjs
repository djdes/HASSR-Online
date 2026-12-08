/**
 * Browser pass for «Свой журнал в ежедневной работе» against a local database (spec AC1–AC8).
 *
 * Run from the repository root with the dev server on :3000 started with a cron secret
 * (`CRON_SECRET=local-pass npm run dev`) and the demo organization seeded:
 *   CRON_SECRET=local-pass node .agent/tasks/own-journals-daily-2026-12-08/raw/browser-pass.cjs
 *
 * Writes screenshots next to this file and the list of checks to browser-pass.json.
 * Telegram is not configured locally: every message the code composes lands in TelegramLog
 * with «bot not configured», and that row is what the checks read.
 * Three demo people get a test Telegram chat for the run and the account is put on the free
 * tariff for the lock checks; both are restored at the end.
 */
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { Client } = require("pg");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const RAW = __dirname;
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/haccp_online?sslmode=disable";
const CRON = process.env.CRON_SECRET || "local-pass";
const PASSWORD = "admin1234";
const ADMIN = "admin@haccp.local";
const COOK = "hotcook1@haccp.local";
const CHEF = "chef@haccp.local";
const JOURNAL = `Температура камеры ${Date.now().toString(36)}`;

const checks = [];
function check(id, ok, detail = "") {
  checks.push({ id, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${id}${detail ? ` — ${detail}` : ""}`);
}
const shot = (page, name, options = {}) => page.screenshot({ path: path.join(RAW, name), ...options });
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
  return { api, post };
};

/** The hourly reminder job, called the way the server's cron calls it. */
async function cron(query = "") {
  const response = await fetch(`${BASE}/api/cron/checklist-reminders${query}`, { headers: { Authorization: `Bearer ${CRON}` } });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** «ЧЧ:ММ» on the organization's clock, `shift` minutes from now, never past 23:55. */
function clockTime(timeZone, shift) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  const read = (type) => Number(parts.find((part) => part.type === type).value);
  const minutes = Math.min(read("hour") * 60 + read("minute") + shift, 23 * 60 + 55);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  const org = (await db.query(`select o.id, o.timezone, o."subscriptionPlan", o."subscriptionEnd", o."trialEndsAt", o."createdAt", o."disabledJournalCodes" as codes from "User" u join "Organization" o on o.id = u."organizationId" where u.email = $1`, [ADMIN])).rows[0];
  if (!org) throw new Error("demo organization is not seeded");
  const people = Object.fromEntries((await db.query(`select id, email, name, "telegramChatId" as chat from "User" where email = any($1)`, [[ADMIN, COOK, CHEF]])).rows.map((row) => [row.email, row]));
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

  // Start from a clean list and a quiet log; the filler and the person to tell get a test chat, the owner does not.
  await dropJournals();
  await db.query(`delete from "TelegramLog" where kind in ('own_journal_reminder', 'own_journal_violation') and "organizationId" = $1`, [org.id]);
  await db.query(`update "User" set "telegramChatId" = '900000002' where id = $1`, [people[COOK].id]);
  await db.query(`update "User" set "telegramChatId" = '900000003' where id = $1`, [people[CHEF].id]);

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
    // ---------------------------------------------------------------- журнал без расписания
    await login(page, ADMIN);
    check("login.owner", true, page.url());
    const { api, post } = apiOf(page);
    const definition = JSON.parse(fs.readFileSync(path.join(RAW, "journal-definition.json"), "utf8"));
    const created = await post("/api/journals/own", { title: JOURNAL, sheet: { form: "rows", frequency: "" }, start: { mode: "definition", definition } });
    const journalId = created.body?.journal?.id ?? created.body?.id;
    check("journal.created", created.status === 201 && Boolean(journalId), `${created.status} ${journalId}`);
    const journalUrl = `${BASE}/journals/own/${journalId}`;

    await go(page, journalUrl);
    await page.waitForSelector("[data-own-journal-page]");
    check("schedule.block-empty", (await page.locator("[data-own-journal-schedule]").count()) === 1 && (await page.locator("[data-own-journal-schedule-empty]").count()) === 1);
    check("today.no-strip-without-schedule", (await page.locator("[data-own-journal-today]").count()) === 0);
    await shot(page, "01-journal-no-schedule.png");
    // Черновик записи, начатой до расписания: расписания у него нет.
    const early = await post("/api/checklists/inspections", { templateId: journalId });
    const earlyRow = (await db.query(`select "assignmentId", status from "ChecklistInspection" where id = $1`, [early.body?.id])).rows[0];
    check("draft.without-schedule", early.status === 201 && earlyRow?.status === "draft" && earlyRow.assignmentId === null, `${early.status} ${JSON.stringify(earlyRow ?? null)}`);

    // ---------------------------------------------------------------- окно расписания
    await page.locator("[data-own-journal-schedule-add]").first().click();
    await page.waitForSelector("[data-assignment-dialog]");
    const dialog = page.locator("[data-assignment-dialog]");
    const frequencies = await dialog.locator("[data-frequency]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-frequency")));
    check("dialog.no-template-step", (await dialog.locator('[data-field="template"]').count()) === 0);
    check("dialog.no-once", frequencies.join(",") === "daily,weekly,monthly", frequencies.join(","));
    const steps = await dialog.locator("[data-step]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-step")));
    check("dialog.steps-renumbered", steps.join(",") === "1,2,3,4", steps.join(","));
    check("dialog.journal-title", flat(await dialog.innerText()).includes(JOURNAL), flat(await dialog.innerText()).slice(0, 120));
    await shot(page, "02-schedule-dialog-empty.png");

    const due = clockTime(org.timezone, 60);
    const pick = async (picker, id, query) => {
      await dialog.locator(`[data-picker="${picker}"]`).click();
      await page.locator("[data-radix-popper-content-wrapper] input").last().fill(query);
      await page.locator(`[data-picker-item="${id}"]`).click();
    };
    await pick("target", `user:${people[COOK].id}`, people[COOK].name.split(" ")[0]);
    await dialog.locator('[data-frequency="daily"]').click();
    await dialog.locator('[data-field="dueTime"]').fill(due);
    await pick("verifier", people[CHEF].id, people[CHEF].name.split(" ")[0]);
    await page.waitForTimeout(300);
    const hint = flat(await dialog.locator("[data-live-hint]").innerText());
    check("dialog.live-hint", hint.includes(people[COOK].name.split(" ")[0]) && hint.includes(due), hint.slice(0, 200));
    await shot(page, "03-schedule-dialog-filled.png");
    await dialog.locator('[data-action="save-assignment"]').click();
    await page.waitForSelector("[data-assignment-dialog]", { state: "detached", timeout: 30000 });
    await page.waitForSelector("[data-own-journal-schedule-row]", { timeout: 30000 });

    const assignment = (await db.query(`select id, "targetKind", "targetId", frequency, "dueTime", "verifierUserId", "remindTelegram", active from "ChecklistAssignment" where "templateId" = $1`, [journalId])).rows;
    const scheduleId = assignment[0]?.id;
    check(
      "schedule.saved",
      assignment.length === 1 && assignment[0].targetKind === "user" && assignment[0].targetId === people[COOK].id && assignment[0].frequency === "daily" && assignment[0].dueTime === due && assignment[0].verifierUserId === people[CHEF].id && assignment[0].remindTelegram === true,
      JSON.stringify(assignment[0] ?? null),
    );

    // Руководитель не получатель, но расписание в его области: продолженный черновик привязывается к нему.
    const resumed = await post("/api/checklists/inspections", { templateId: journalId });
    const resumedRow = (await db.query(`select "assignmentId" from "ChecklistInspection" where id = $1`, [early.body?.id])).rows[0];
    check("draft.resumed-gets-schedule", resumed.status === 200 && resumed.body?.id === early.body?.id && resumed.body?.resumed === true && resumedRow?.assignmentId === scheduleId, `${resumed.status} ${JSON.stringify(resumedRow ?? null)}`);

    // ---------------------------------------------------------------- «сегодня ждёт»
    await page.waitForSelector('[data-own-journal-today="pending"]', { timeout: 30000 });
    const rowText = flat(await page.locator("[data-own-journal-schedule-row]").first().innerText());
    check("schedule.row", (await page.locator('[data-own-journal-schedule-row][data-status="pending"]').count()) === 1 && rowText.includes(people[COOK].name.split(" ")[0]) && rowText.includes(due), rowText);
    const strip = flat(await page.locator("[data-own-journal-today]").innerText());
    check("today.strip-pending", strip.includes(due) && (await page.locator("[data-own-journal-today-fill]").count()) === 1, strip);
    const sheetHeader = flat(await page.locator("[data-own-journal-sheet]").innerText()).toLocaleUpperCase("ru-RU");
    check("sheet.frequency-from-schedule", sheetHeader.includes("ПЕРИОДИЧНОСТЬ КОНТРОЛЯ") && sheetHeader.includes(`КАЖДЫЙ ДЕНЬ ДО ${due}`), sheetHeader.slice(0, 220));
    await shot(page, "04-journal-pending.png");

    await go(page, `${BASE}/journals/own`);
    const card = page.locator(`[data-own-journal-card="${journalId}"]`);
    const cardText = flat(await card.innerText());
    check("list.card-today", (await card.locator('[data-own-journal-card-today="pending"]').count()) === 1 && cardText.includes(due), cardText);
    await shot(page, "05-list-pending.png");

    await go(page, `${BASE}/dashboard`);
    await page.waitForSelector("[data-own-journals-today]", { timeout: 30000 });
    const dash = page.locator("[data-own-journals-today]");
    const dashText = flat(await dash.innerText());
    check("dashboard.card", dashText.includes(JOURNAL) && flat(await dash.locator("[data-own-journals-today-count]").innerText()).includes("0 из 1") && (await dash.locator('[data-own-journals-today-row="pending"]').count()) === 1, dashText);
    const dashLink = await dash.locator(`a[href*="/journals/own/${journalId}"]`).first().getAttribute("href");
    check("dashboard.link-opens-fill", dashLink === `/journals/own/${journalId}?fill=1`, dashLink);
    await dash.scrollIntoViewIfNeeded();
    await shot(page, "06-dashboard-pending.png");
    await dash.screenshot({ path: path.join(RAW, "06-dashboard-card.png") });

    // ---------------------------------------------------------------- чек-листы не видят журнал
    const assignments = await api("/api/checklists/assignments");
    check("checklists.api-has-no-journal", assignments.status === 200 && !(assignments.body?.assignments ?? []).some((row) => row.id === scheduleId || row.templateId === journalId), `${assignments.status}, строк ${assignments.body?.assignments?.length}`);
    await go(page, `${BASE}/checklists/assignments`);
    check("checklists.page-has-no-journal", !(await page.locator("body").innerText()).includes(JOURNAL));

    // ---------------------------------------------------------------- отказы API
    const base = { templateId: journalId, targetKind: "user", targetId: people[ADMIN].id, dueTime: clockTime(org.timezone, 90), remindTelegram: true };
    const once = await post("/api/checklists/assignments", { ...base, frequency: "once", onceDate: "2030-01-01" });
    check("api.once-refused", once.status === 400, `${once.status} ${once.body?.error}`);
    const foreign = await post("/api/checklists/inspections", { templateId: journalId, assignmentId: scheduleId });
    check("api.client-assignment-refused", foreign.status === 404, `${foreign.status} ${foreign.body?.error}`);

    // ---------------------------------------------------------------- напоминание
    const dry = await cron("?dryRun=1");
    const planned = (dry.body?.reminders ?? []).find((row) => row.assignmentId === scheduleId);
    check(
      "reminder.dry-run",
      dry.status === 200 && dry.body?.dryRun === true && planned?.kind === "journal" && planned.template === JOURNAL && planned.dueTime === due && planned.overdue === false && planned.recipients.length === 1 && planned.recipients[0].userId === people[COOK].id,
      JSON.stringify(planned ?? dry.body),
    );
    const noAuth = await fetch(`${BASE}/api/cron/checklist-reminders?dryRun=1`);
    check("reminder.cron-needs-secret", noAuth.status === 401 || noAuth.status === 403, noAuth.status);
    const sentRun = await cron();
    const reminder = (await db.query(`select "chatId", body, status, error, "userId" from "TelegramLog" where kind = 'own_journal_reminder' and "organizationId" = $1 order by "createdAt" desc`, [org.id])).rows;
    check(
      "reminder.composed",
      sentRun.status === 200 && reminder.length === 1 && reminder[0].chatId === "900000002" && reminder[0].userId === people[COOK].id && reminder[0].body.includes(`Журнал: ${JOURNAL}`) && reminder[0].body.includes(due),
      JSON.stringify(reminder[0] ?? sentRun.body),
    );
    fs.writeFileSync(path.join(RAW, "telegram-reminder.txt"), `${reminder[0]?.body ?? ""}\n\n[status: ${reminder[0]?.status}; ${reminder[0]?.error ?? ""}]\n`);
    const again = await cron("?dryRun=1");
    check("reminder.once-per-period", !(again.body?.reminders ?? []).some((row) => row.assignmentId === scheduleId), `запланировано ${again.body?.reminders?.length}`);

    // ---------------------------------------------------------------- сотрудник заполняет
    const staff = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" });
    const cook = await staff.newPage();
    watch(cook, "cook");
    await login(cook, COOK);
    check("login.cook", true, cook.url());
    await go(cook, journalUrl);
    await cook.waitForSelector("[data-own-journal-page]");
    check(
      "cook.sees-schedule-read-only",
      (await cook.locator("[data-own-journal-schedule-row]").count()) === 1 && (await cook.locator("[data-own-journal-schedule-add], [data-own-journal-schedule-edit], [data-own-journal-schedule-toggle], [data-own-journal-schedule-remove]").count()) === 0,
    );
    check("cook.strip-pending", (await cook.locator('[data-own-journal-today="pending"]').count()) === 1);
    await shot(cook, "07-cook-journal-pending.png");

    // Кнопка из Telegram ведёт сюда же: журнал с `?fill=1` сам открывает окно записи.
    await go(cook, `${journalUrl}?fill=1`);
    await cook.waitForSelector("[data-own-journal-fill]", { timeout: 30000 });
    await cook.waitForFunction(() => !window.location.search.includes("fill"), null, { timeout: 15000 }).catch(() => undefined);
    check("fill.opens-from-link", (await cook.locator("[data-own-journal-fill]").count()) === 1 && !cook.url().includes("fill=1"), cook.url());
    const fill = cook.locator("[data-own-journal-fill]");
    await fill.getByText("Дверь закрыта").first().waitFor();
    const question = (title) => fill.locator("div.space-y-2.rounded-2xl").filter({ hasText: title }).first();
    await question("Температура, °C").locator("input").first().fill("9");
    await question("Дверь закрыта").getByRole("button", { name: "Нет", exact: true }).click();
    await question("Что сделали").locator("textarea, input").first().fill("Переложили продукты, вызвали мастера");
    await shot(cook, "08-cook-fill.png");
    await cook.click("[data-own-journal-fill-save]");
    await cook.waitForSelector("[data-own-journal-fill]", { state: "detached", timeout: 30000 });
    await cook.waitForSelector('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]', { timeout: 30000 });
    await cook.waitForSelector('[data-own-journal-today="done"]', { timeout: 30000 });
    check("cook.strip-done", (await cook.locator("[data-own-journal-today-fill]").count()) === 0 && (await cook.locator('[data-own-journal-schedule-row][data-status="done"]').count()) === 1);
    await shot(cook, "09-cook-journal-done.png");

    const record = (await db.query(`select id, status, "assignmentId", "completedByName" from "ChecklistInspection" where "templateId" = $1 and status = 'completed'`, [journalId])).rows;
    check("record.attached-to-schedule", record.length === 1 && record[0].status === "completed" && record[0].assignmentId === scheduleId, JSON.stringify(record));

    // ---------------------------------------------------------------- сообщение о нарушении
    let notice = [];
    for (let attempt = 0; attempt < 20 && notice.length === 0; attempt += 1) {
      notice = (await db.query(`select "chatId", body, status, error, "userId", "dedupeKey" from "TelegramLog" where kind = 'own_journal_violation' and "organizationId" = $1`, [org.id])).rows;
      if (notice.length === 0) await page.waitForTimeout(500);
    }
    const body = notice[0]?.body ?? "";
    check(
      "violation.notice-composed",
      notice.length === 1 && notice[0].chatId === "900000003" && notice[0].userId === people[CHEF].id && body.includes(`Нарушение в журнале: ${JOURNAL}`) && body.includes(people[COOK].name) && body.includes("Температура, °C: 9") && body.includes("Дверь закрыта: Нет") && notice[0].dedupeKey === `own-journal-violation:${record[0]?.id}:${people[CHEF].id}`,
      JSON.stringify(notice),
    );
    fs.writeFileSync(path.join(RAW, "telegram-violation.txt"), `${body}\n\n[status: ${notice[0]?.status}; ${notice[0]?.error ?? ""}]\n`);
    const verifierNote = (await db.query(`select count(*)::int as n from "TelegramLog" where "organizationId" = $1 and "createdAt" > now() - interval '10 minutes' and body like '%Проверка завершена%'`, [org.id])).rows[0].n;
    check("violation.no-checklist-notice", verifierNote === 0, `сообщений «Проверка завершена»: ${verifierNote}`);

    // ---------------------------------------------------------------- у руководителя — «заполнен»
    await go(page, journalUrl);
    await page.waitForSelector('[data-own-journal-today="done"]', { timeout: 30000 });
    const sheetRow = flat(await page.locator('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]').first().innerText());
    check("owner.journal-done", (await page.locator('[data-own-journal-schedule-row][data-status="done"]').count()) === 1 && sheetRow.includes("9") && sheetRow.includes("Нет"), sheetRow);
    await shot(page, "10-journal-done.png");
    await go(page, `${BASE}/journals/own`);
    check("list.card-done", (await page.locator(`[data-own-journal-card="${journalId}"] [data-own-journal-card-today="done"]`).count()) === 1);
    await shot(page, "11-list-done.png");
    await go(page, `${BASE}/dashboard`);
    const doneCard = page.locator("[data-own-journals-today]");
    check("dashboard.all-done", (await doneCard.count()) === 1 && flat(await doneCard.locator("[data-own-journals-today-count]").innerText()) === "Все заполнены" && (await doneCard.locator('[data-own-journals-today-row="done"]').count()) === 1, (await doneCard.count()) ? flat(await doneCard.innerText()) : "карточки нет");
    await doneCard.scrollIntoViewIfNeeded();
    await doneCard.screenshot({ path: path.join(RAW, "12-dashboard-card-done.png") });
    const afterDone = await cron("?dryRun=1");
    check("reminder.none-after-done", !(afterDone.body?.reminders ?? []).some((row) => row.assignmentId === scheduleId));

    // ---------------------------------------------------------------- просрочено (второй журнал)
    const late = await post("/api/journals/own", { title: `${JOURNAL} — уборка`, sheet: { form: "rows", frequency: "" }, start: { mode: "definition", definition } });
    const lateId = late.body?.journal?.id ?? late.body?.id;
    const lateDue = clockTime(org.timezone, -30);
    const lateSchedule = await post("/api/checklists/assignments", { templateId: lateId, targetKind: "user", targetId: people[ADMIN].id, frequency: "daily", dueTime: lateDue, remindTelegram: true });
    check("api.schedule-created", lateSchedule.status === 201, `${lateSchedule.status} ${lateSchedule.body?.error ?? ""}`);
    // Срок расписания, заведённого сегодня после срока, начинается с завтра: переносим запуск на вчера.
    await db.query(`update "ChecklistAssignment" set "createdAt" = now() - interval '1 day' where id = $1`, [lateSchedule.body?.assignment?.id]);
    await go(page, `${BASE}/journals/own/${lateId}`);
    await page.waitForSelector("[data-own-journal-today]", { timeout: 30000 });
    check("today.strip-overdue", (await page.locator('[data-own-journal-today="overdue"]').count()) === 1, flat(await page.locator("[data-own-journal-today]").innerText()));
    await shot(page, "13-journal-overdue.png");
    await go(page, `${BASE}/dashboard`);
    const mixed = page.locator("[data-own-journals-today]");
    const order = await mixed.locator("[data-own-journals-today-row]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-journals-today-row")));
    check("dashboard.overdue-first", order.join(",") === "overdue,done" && flat(await mixed.locator("[data-own-journals-today-count]").innerText()).includes("1 из 2"), `${order.join(",")} · ${flat(await mixed.locator("[data-own-journals-today-count]").innerText())}`);
    await mixed.scrollIntoViewIfNeeded();
    await mixed.screenshot({ path: path.join(RAW, "14-dashboard-card-mixed.png") });
    await go(page, `${BASE}/journals/own`);
    await shot(page, "15-list-mixed.png");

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
    await go(page, `${BASE}/journals/own/${lateId}`);
    check("dark.theme-on", (await page.locator('.app-shell[data-app-theme="dark"]').count()) > 0);
    await shot(page, "16-journal-overdue-dark.png");
    await go(page, journalUrl);
    await shot(page, "17-journal-done-dark.png");
    await page.locator("[data-own-journal-schedule-edit]").first().click();
    await page.waitForSelector("[data-assignment-dialog]");
    await page.waitForTimeout(400);
    await shot(page, "18-schedule-dialog-dark.png");
    await page.keyboard.press("Escape");
    await go(page, `${BASE}/journals/own`);
    await shot(page, "19-list-dark.png");
    await go(page, `${BASE}/dashboard`);
    await page.locator("[data-own-journals-today]").scrollIntoViewIfNeeded();
    await page.locator("[data-own-journals-today]").screenshot({ path: path.join(RAW, "20-dashboard-card-dark.png") });
    await useTheme(page, "light");

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ru-RU", storageState: await context.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, "phone");
    const overflowOf = () => mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await go(mobile, `${BASE}/journals/own/${lateId}`);
    await mobile.waitForSelector("[data-own-journal-today]");
    check("mobile.journal-fits", (await overflowOf()) <= 1 && (await mobile.locator("[data-own-journal-today-fill]").isVisible()), `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "21-mobile-journal.png") });
    await mobile.locator("[data-own-journal-schedule-edit]").first().click();
    await mobile.waitForSelector("[data-assignment-dialog]");
    await mobile.waitForTimeout(400);
    check("mobile.dialog-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "22-mobile-dialog.png") });
    await mobile.keyboard.press("Escape");
    await go(mobile, `${BASE}/dashboard`);
    await mobile.locator("[data-own-journals-today]").scrollIntoViewIfNeeded();
    check("mobile.dashboard-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "23-mobile-dashboard.png") });
    await go(mobile, `${BASE}/journals/own`);
    check("mobile.list-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "24-mobile-list.png") });
    await phone.close();

    // ---------------------------------------------------------------- пауза, правка, удаление
    await go(page, journalUrl);
    await page.locator("[data-own-journal-schedule-toggle]").first().click();
    await page.waitForSelector("[data-own-journal-today]", { state: "detached", timeout: 30000 });
    const paused = (await db.query(`select active from "ChecklistAssignment" where id = $1`, [scheduleId])).rows[0];
    check("schedule.pause", paused?.active === false && (await page.locator("[data-own-journal-today]").count()) === 0, flat(await page.locator("[data-own-journal-schedule-row]").first().innerText()));
    await shot(page, "25-schedule-paused.png");
    await page.locator("[data-own-journal-schedule-toggle]").first().click();
    await page.waitForSelector("[data-own-journal-today]", { timeout: 30000 });
    check("schedule.resume", (await db.query(`select active from "ChecklistAssignment" where id = $1`, [scheduleId])).rows[0]?.active === true);

    await page.locator("[data-own-journal-schedule-edit]").first().click();
    await page.waitForSelector("[data-assignment-dialog]");
    const edit = page.locator("[data-assignment-dialog]");
    check("dialog.edit-keeps-values", (await edit.locator('[data-field="dueTime"]').inputValue()) === due && (await edit.locator('[data-frequency="daily"]').getAttribute("aria-checked")) === "true");
    await edit.locator('[data-frequency="weekly"]').click();
    await page.waitForTimeout(300);
    await edit.locator('[data-action="save-assignment"]').click();
    await page.waitForSelector("[data-assignment-dialog]", { state: "detached", timeout: 30000 });
    await page.waitForTimeout(800);
    const edited = (await db.query(`select frequency, weekday from "ChecklistAssignment" where id = $1`, [scheduleId])).rows[0];
    check("schedule.edit", edited?.frequency === "weekly" && edited.weekday >= 1, JSON.stringify(edited));

    await page.locator("[data-own-journal-schedule-remove]").first().click();
    await page.locator("[data-own-journal-schedule-remove-confirm]").click();
    await page.waitForSelector("[data-own-journal-schedule-empty]", { timeout: 30000 });
    const left = (await db.query(`select count(*)::int as n from "ChecklistAssignment" where "templateId" = $1`, [journalId])).rows[0].n;
    const kept = (await db.query(`select count(*)::int as n from "ChecklistInspection" where "templateId" = $1 and status = 'completed'`, [journalId])).rows[0].n;
    check("schedule.remove-keeps-records", left === 0 && kept === 1, `расписаний ${left}, записей ${kept}`);

    // ---------------------------------------------------------------- бесплатный тариф
    // Подписки нет, пробные дни давно прошли, в работе один сотрудник и один журнал.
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
    const lockedSchedule = await post("/api/checklists/assignments", { ...base, frequency: "daily" });
    check("free.schedule-402", lockedSchedule.status === 402 && lockedSchedule.body?.code === "billing_feature_locked", `${lockedSchedule.status} ${lockedSchedule.body?.code}`);
    // У второго журнала расписание осталось и срок не закрыт: без возможности тарифа напоминаний нет.
    await db.query(`update "ChecklistAssignment" set "dueTime" = $2, "lastReminderPeriodKey" = null where id = $1`, [lateSchedule.body?.assignment?.id, clockTime(org.timezone, 60)]);
    const freeDry = await cron("?dryRun=1");
    check("free.no-reminders", freeDry.status === 200 && !(freeDry.body?.reminders ?? []).some((row) => row.kind === "journal"), JSON.stringify(freeDry.body?.reminders ?? freeDry.body));
    await go(page, `${BASE}/journals/own/${lateId}`);
    await page.waitForSelector("[data-own-journal-page]");
    check("free.no-schedule-controls", (await page.locator("[data-own-journal-schedule-add], [data-own-journal-schedule-edit]").count()) === 0 && (await page.locator("[data-own-journal-today]").count()) === 0);
    await shot(page, "26-free-journal.png");
    await go(page, `${BASE}/dashboard`);
    check("free.no-dashboard-card", (await page.locator("[data-own-journals-today]").count()) === 0);
    await restore();
    parked = [];
    let back = null;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      back = await api("/api/journals/own");
      if (back.body?.unlocked === true) break;
      await page.waitForTimeout(1500);
    }
    await db.query(`update "User" set "telegramChatId" = '900000002' where id = $1`, [people[COOK].id]);
    const paidDry = await cron("?dryRun=1");
    check("paid.reminders-back", back.body?.unlocked === true && (paidDry.body?.reminders ?? []).some((row) => row.kind === "journal" && row.assignmentId === lateSchedule.body?.assignment?.id), JSON.stringify(paidDry.body?.reminders ?? paidDry.body));

    // The login page logs a development-only React warning of its own; refused API calls (400, 402, 404) are the checks above.
    const noise = consoleErrors.filter((line) => !/^\S+ \/login:/.test(line) && !/favicon|Failed to load resource: the server responded with a status of (400|402|404)/.test(line));
    check("console.clean", noise.length === 0, noise.slice(0, 5).join(" | "));
    await staff.close();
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
