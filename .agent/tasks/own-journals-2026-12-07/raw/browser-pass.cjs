/**
 * Browser pass for «Свои журналы» against a local database (spec AC3–AC6, AC9).
 *
 * Run from the repository root with the dev server on :3000 and the demo
 * organization seeded (`npx tsx prisma/seed.ts && npx tsx prisma/seed-haccp-demo.ts`):
 *   node .agent/tasks/own-journals-2026-12-07/raw/browser-pass.cjs
 *
 * Writes screenshots next to this file and the list of checks to browser-pass.json.
 * The demo account is put on the free tariff for the lock checks and restored at the end.
 */
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { Client } = require("pg");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const RAW = __dirname;
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/haccp_online?sslmode=disable";
const LOGIN = { email: "admin@haccp.local", password: "admin1234" };
const JOURNAL = `Журнал обхода цеха ${Date.now().toString(36)}`;

const checks = [];
function check(id, ok, detail = "") {
  checks.push({ id, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${id}${detail ? ` — ${detail}` : ""}`);
}
const shot = (page, name, options = {}) => page.screenshot({ path: path.join(RAW, name), ...options });

async function boxOf(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no box");
  return box;
}

/**
 * Pointer drag the way a person does it: press on the source, leave the 6px
 * threshold, travel to the target and release. The target is measured after
 * the drag has started, because the page may have scrolled to show the source.
 * `at` picks the point inside the target: "top" (upper edge), "middle" or "bottom".
 */
async function drag(page, source, target, { at = "middle", hold } = {}) {
  // A new criterion is scrolled into view smoothly after it is added: let the page settle first.
  await page.waitForTimeout(700);
  await target.scrollIntoViewIfNeeded();
  const from = await boxOf(source);
  const start = { x: from.x + Math.min(from.width / 2, 40), y: from.y + from.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 5, start.y + 12, { steps: 5 });
  const point = async () => {
    const to = await boxOf(target);
    return { x: to.x + to.width / 2, y: at === "top" ? to.y + 5 : at === "bottom" ? to.y + to.height - 5 : to.y + to.height / 2 };
  };
  let end = await point();
  await page.mouse.move(end.x, end.y - 2, { steps: 20 });
  // The insert line shifts the rows a little: follow the target the way an eye does.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.waitForTimeout(150);
    const next = await point();
    const settled = Math.abs(next.y - end.y) < 2 && Math.abs(next.x - end.x) < 2;
    end = next;
    await page.mouse.move(end.x, end.y, { steps: 3 });
    if (settled) break;
  }
  await page.waitForTimeout(120);
  // React paints the insert line on the next frame after the last move.
  await page.waitForTimeout(250);
  if (hold) await hold();
  await page.mouse.up();
  await page.waitForTimeout(300);
}

const criteria = (page) => page.locator("[data-own-criterion]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-criterion")));
const sectionsOf = (page) => page.locator("[data-own-section]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-own-section")));
const saved = (page) => page.waitForSelector('[data-own-journal-builder][data-save-status="saved"]', { timeout: 20000 });

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  const org = (await db.query(`select o.id, o."subscriptionPlan", o."subscriptionEnd", o."trialEndsAt", o."createdAt" from "User" u join "Organization" o on o.id = u."organizationId" where u.email = $1`, [LOGIN.email])).rows[0];
  if (!org) throw new Error("demo organization is not seeded");
  const trial = (await db.query(`select value from "PlatformSetting" where key = 'billing.trial'`)).rows[0];
  const journalSet = (await db.query(`select "disabledJournalCodes" as codes from "Organization" where id = $1`, [org.id])).rows[0].codes;
  let parked = [];
  // Journals left by earlier runs of this script would crowd the screenshots: start from a clean list.
  await db.query(`delete from "ChecklistInspection" where "templateId" in (select id from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1)`, [org.id]);
  await db.query(`delete from "ChecklistTemplate" where kind = 'journal' and "organizationId" = $1`, [org.id]);
  const POINTS = [
    { id: "own-journal-pass-point-a", name: "Цех на Лесной" },
    { id: "own-journal-pass-point-b", name: "Кафе на Садовой" },
  ];
  const dropPoints = async () => {
    await db.query(`update "Organization" set "perLocationJournals" = false where id = $1`, [org.id]);
    await db.query(`delete from "Building" where id = any($1)`, [POINTS.map((point) => point.id)]);
  };
  const restore = async () => {
    await dropPoints();
    await db.query(`update "Organization" set "disabledJournalCodes" = $2::jsonb where id = $1`, [org.id, JSON.stringify(journalSet)]);
    if (parked.length) await db.query(`update "User" set "isActive" = true where id = any($1)`, [parked]);
    await db.query(`update "Organization" set "subscriptionPlan" = $2, "subscriptionEnd" = $3, "trialEndsAt" = $4, "createdAt" = $5 where id = $1`, [
      org.id,
      org.subscriptionPlan,
      org.subscriptionEnd,
      org.trialEndsAt,
      org.createdAt,
    ]);
    if (trial) await db.query(`update "PlatformSetting" set value = $1 where key = 'billing.trial'`, [trial.value]);
  };

  // The repository pins its own Playwright; the sandbox ships one Chromium (PW_CHROMIUM overrides the path).
  const executablePath = process.env.PW_CHROMIUM || (fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
  const browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" });
  const page = await context.newPage();
  const consoleErrors = [];
  const where = () => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return "?";
    }
  };
  page.on("pageerror", (error) => consoleErrors.push(`${where()}: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${where()}: ${message.text()}`);
  });

  try {
    // ---------------------------------------------------------------- вход
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    // Hydration of the form can wipe a value typed too early: type until both fields keep it.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.fill("#email", LOGIN.email);
      await page.fill("#password", LOGIN.password);
      await page.waitForTimeout(400);
      if ((await page.inputValue("#email")) === LOGIN.email && (await page.inputValue("#password")) === LOGIN.password) break;
    }
    await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60000 }), page.click('button[type="submit"]')]);
    check("login", true, page.url());
    // The seeded demo account has not accepted the current offer yet: the cabinet asks once.
    const terms = page.getByRole("button", { name: "Принять и продолжить" });
    if (await terms.isVisible({ timeout: 8000 }).catch(() => false)) {
      await page.getByRole("checkbox").first().click();
      await terms.click();
      await terms.waitFor({ state: "detached", timeout: 20000 });
    }

    const api = (url, init) =>
      page.evaluate(
        async ([target, options]) => {
          const response = await fetch(target, options);
          return { status: response.status, body: await response.json().catch(() => null) };
        },
        [url, init ?? {}],
      );
    const post = (url, body, method = "POST") => api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    const start = await api("/api/journals/own");
    check("api.unlocked-on-paid", start.status === 200 && start.body?.unlocked === true && start.body?.canManage === true, JSON.stringify({ status: start.status, unlocked: start.body?.unlocked }));

    // ---------------------------------------------------------------- список и мастер
    await page.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    check("list.page", (await page.locator("[data-own-journals-page]").count()) === 1);
    await shot(page, "01-list.png");
    // Пункт меню — в панели раздела «Журналы» (строка разделов над страницей).
    await page.getByRole("button", { name: /Журналы/ }).first().click().catch(() => undefined);
    const menuLink = page.locator('a[href="/journals/own"]').first();
    await menuLink.waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined);
    check("menu.item", (await menuLink.count()) > 0, (await menuLink.count()) > 0 ? (await menuLink.innerText()).trim() : "нет ссылки");
    await page.waitForTimeout(600);
    await shot(page, "01-menu.png");
    await page.keyboard.press("Escape");

    await page.locator('[data-own-journal-create="open"]').first().click();
    await page.waitForSelector('[data-own-journal-wizard="start"]');
    check("wizard.three-starts", (await page.locator("[data-own-journal-start]").count()) === 3);
    await shot(page, "02-wizard-start.png");
    await page.click('[data-own-journal-start="blank"]');
    await page.waitForSelector('[data-own-journal-wizard="details"]');
    await page.fill("[data-own-journal-name]", JOURNAL);
    await page.click('[data-own-journal-form="rows"]');
    await shot(page, "03-wizard-details.png");
    await Promise.all([page.waitForURL(/\/journals\/own\/[^/]+\/edit/, { timeout: 60000 }), page.click("[data-own-journal-submit]")]);
    const journalId = page.url().match(/\/journals\/own\/([^/]+)\/edit/)[1];
    check("wizard.created", Boolean(journalId), journalId);

    // ---------------------------------------------------------------- конструктор
    await page.waitForSelector("[data-own-journal-builder]");
    await page.waitForLoadState("networkidle");
    check("builder.palette", (await page.locator('[data-own-palette^="new:"]').count()) === 12, `${await page.locator('[data-own-palette^="new:"]').count()} блоков`);
    const initial = await criteria(page);
    check("builder.starts-with-one", initial.length === 1, `${initial.length}`);
    await shot(page, "04-builder-start.png");

    // палитра → конец раздела
    await drag(page, page.locator('[data-own-palette="new:number"]'), page.locator("[data-own-section-tail]").first());
    let order = await criteria(page);
    const numberId = order.find((id) => !initial.includes(id));
    check("dnd.palette-to-end", order.length === 2 && order[1] === numberId, order.join(","));

    // палитра → перед первым критерием (верхняя половина строки), со снимком линии вставки
    let lineSeen = false;
    await drag(page, page.locator('[data-own-palette="new:yes_no"]'), page.locator(`[data-own-criterion="${order[0]}"]`), {
      at: "top",
      hold: async () => {
        lineSeen = await page
          .locator("[data-own-insert-line]")
          .first()
          .waitFor({ state: "visible", timeout: 3000 })
          .then(() => true, () => false);
        await shot(page, "05-builder-dragging.png");
      },
    });
    order = await criteria(page);
    const yesNoId = order.find((id) => id !== numberId && !initial.includes(id));
    check("dnd.palette-before-first", order.length === 3 && order[0] === yesNoId, order.join(","));
    check("dnd.insert-line-shown", lineSeen);

    // Указатель одним движением встал на верхний край строки и замер: линия вставки уже на месте
    // (dnd-kit сообщает новую цель в onDragOver, а не в onDragMove). Esc отменяет перенос.
    {
      const target = page.locator(`[data-own-criterion="${order[0]}"]`);
      await page.waitForTimeout(700);
      await target.scrollIntoViewIfNeeded();
      const from = await boxOf(page.locator('[data-own-palette="new:yes_no"]'));
      await page.mouse.move(from.x + 40, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 45, from.y + from.height / 2 + 12, { steps: 5 });
      const to = await boxOf(target);
      await page.mouse.move(to.x + to.width / 2, to.y + 5, { steps: 1 });
      const jumped = await page
        .locator("[data-own-insert-line]")
        .first()
        .waitFor({ state: "visible", timeout: 3000 })
        .then(() => true, () => false);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.waitForTimeout(300);
      check("dnd.insert-line-after-jump", jumped);
      check("dnd.escape-cancels", (await criteria(page)).join(",") === order.join(","));
    }

    // существующий критерий за ручку: первый («Да / Нет») — под второй
    await drag(page, page.locator(`[data-own-criterion="${yesNoId}"] [data-own-criterion-grip]`), page.locator(`[data-own-criterion="${order[1]}"]`), { at: "bottom" });
    order = await criteria(page);
    check("dnd.reorder-criterion", order[1] === yesNoId, order.join(","));

    // второй раздел кнопкой, текст в него перетаскиванием, раздел — наверх за ручку
    await page.click("[data-own-builder-add-section]");
    let sectionIds = await sectionsOf(page);
    check("section.add-button", sectionIds.length === 2, sectionIds.join(","));
    await drag(page, page.locator('[data-own-palette="new:text"]'), page.locator(`[data-own-section-tail="${sectionIds[1]}"]`));
    const inSecond = await page.locator(`[data-own-section="${sectionIds[1]}"] [data-own-criterion]`).count();
    check("dnd.palette-to-other-section", inSecond === 1, `${inSecond}`);
    const textId = (await criteria(page)).find((id) => ![...order].includes(id));
    await drag(page, page.locator(`[data-own-section="${sectionIds[1]}"] [data-own-section-grip]`), page.locator(`[data-own-section="${sectionIds[0]}"]`), { at: "top" });
    const moved = await sectionsOf(page);
    check("dnd.reorder-section", moved[0] === sectionIds[1], moved.join(","));
    // …и обратно кнопкой «Раздел ниже» (замена перетаскиванию)
    await page.locator(`[data-own-section="${moved[0]}"] button[aria-label="Раздел ниже"]`).click();
    sectionIds = await sectionsOf(page);
    check("section.step-button", sectionIds[0] === moved[1], sectionIds.join(","));

    // «+» на блоке и двойной щелчок добавляют в конец
    const beforePlus = (await criteria(page)).length;
    await page.locator('[data-own-palette="new:photo"] button').click();
    await page.locator('[data-own-palette="new:signature"]').dblclick({ position: { x: 30, y: 12 } });
    check("palette.plus-and-double-click", (await criteria(page)).length === beforePlus + 2, `${beforePlus} → ${(await criteria(page)).length}`);

    // правка критериев на месте
    await page.locator(`[data-own-criterion="${yesNoId}"] [data-own-criterion-open]`).click();
    await page.waitForSelector(`[data-own-criterion-editor="${yesNoId}"]`);
    await page.fill(`[data-own-criterion-editor="${yesNoId}"] [data-own-criterion-title]`, "Пол чистый");
    await page.click(`[data-own-criterion-editor="${yesNoId}"] [data-own-criterion-quick-action="comment"]`);
    check(
      "editor.quick-comment",
      (await page.getAttribute(`[data-own-criterion-editor="${yesNoId}"] [data-own-criterion-quick-action="comment"]`, "aria-pressed")) === "true",
    );
    await page.locator(`[data-own-criterion="${numberId}"] [data-own-criterion-open]`).click();
    await page.waitForSelector(`[data-own-criterion-editor="${numberId}"]`);
    await page.fill(`[data-own-criterion-editor="${numberId}"] [data-own-criterion-title]`, "Температура в цехе");
    await page.fill(`[data-own-criterion-editor="${numberId}"] [data-own-criterion-norm="from"]`, "18");
    await page.fill(`[data-own-criterion-editor="${numberId}"] [data-own-criterion-norm="to"]`, "25");
    await page.fill(`[data-own-criterion-editor="${numberId}"] [data-own-criterion-weight]`, "3");
    check("editor.norm", (await page.inputValue(`[data-own-criterion-editor="${numberId}"] [data-own-criterion-norm="to"]`)) === "25");
    await page.locator(`[data-own-criterion="${initial[0]}"] [data-own-criterion-open]`).click();
    await page.fill(`[data-own-criterion-editor="${initial[0]}"] [data-own-criterion-title]`, "Инвентарь на месте");

    // живой лист: графа листа выбирает критерий
    const column = page.locator(`[data-own-builder-sheet] [data-own-sheet-column="${yesNoId}"]`).first();
    check("sheet.live-column", (await column.innerText()).includes("Пол чистый"), (await column.innerText()).trim());
    await column.click();
    await page.waitForSelector(`[data-own-criterion-editor="${yesNoId}"]`);
    check("sheet.click-selects-criterion", (await page.locator(`[data-own-criterion="${yesNoId}"] [data-selected="true"]`).count()) === 1);
    check("sheet.sample-row", (await page.locator('[data-own-builder-sheet] [data-own-sheet-row="sample"]').count()) === 1);
    await page.click('[data-own-builder-form="days"]');
    check("sheet.days-form", (await page.locator('[data-own-builder-sheet] [data-own-sheet-table="days"]').count()) === 1);
    await saved(page);
    await shot(page, "06-builder-days.png");
    await page.click('[data-own-builder-form="rows"]');
    check("sheet.rows-form", (await page.locator('[data-own-builder-sheet] [data-own-sheet-table="rows"]').count()) === 1);
    await saved(page);
    check("builder.autosave", true, await page.locator("[data-own-builder-status]").innerText());
    await shot(page, "07-builder-built.png");
    await shot(page, "07-builder-built-full.png", { fullPage: true });

    // конфликт правок: чужое сохранение поднимает версию, своё не перезаписывает
    const current = await api(`/api/journals/own/${journalId}`);
    const foreign = await post(
      `/api/journals/own/${journalId}`,
      { title: current.body.journal.title, definition: current.body.journal.definition, sheet: { form: "rows", frequency: "каждую смену" }, version: current.body.journal.version },
      "PATCH",
    );
    check("conflict.foreign-save", foreign.status === 200, `${foreign.status}`);
    await page.fill("[data-own-builder-title]", `${JOURNAL} (правка)`);
    await page.waitForSelector('[data-own-journal-builder][data-save-status="conflict"]', { timeout: 20000 });
    const kept = await api(`/api/journals/own/${journalId}`);
    check("conflict.not-overwritten", kept.body.journal.title === JOURNAL && kept.body.journal.sheet.frequency === "каждую смену", kept.body.journal.title);
    await shot(page, "08-builder-conflict.png");

    // ---------------------------------------------------------------- лист и заполнение
    page.once("dialog", (dialog) => dialog.accept());
    await page.goto(`${BASE}/journals/own/${journalId}`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-own-journal-page]");
    const header = await page.locator("[data-own-journal-sheet]").innerText();
    // Название на бумаге набрано прописными (CSS), поэтому сравниваем без регистра.
    const paper = header.toLocaleUpperCase("ru-RU");
    check(
      "page.paper-header",
      paper.includes("СИСТЕМА ХАССП") && paper.includes(JOURNAL.toLocaleUpperCase("ru-RU")) && paper.includes("НАЧАТ") && paper.includes("ОКОНЧЕН") && paper.includes("СТР. 1 ИЗ 1") && paper.includes("ПЕРИОДИЧНОСТЬ КОНТРОЛЯ") && paper.includes("КАЖДУЮ СМЕНУ"),
      header.slice(0, 190).replace(/\s+/g, " "),
    );
    check("page.total-column", /Итог, %/.test(header) && /Примечание/.test(header));
    await shot(page, "09-journal-empty.png");

    await page.click('[data-own-journal-fill-open="open"]');
    await page.waitForSelector("[data-own-journal-fill]");
    const dialog = page.locator("[data-own-journal-fill]");
    await dialog.getByText("Пол чистый").first().waitFor();
    const question = (title) => dialog.locator("div.space-y-2.rounded-2xl").filter({ hasText: title }).first();
    await question("Температура в цехе").locator("input").first().fill("31");
    await question("Пол чистый").getByRole("button", { name: "Нет", exact: true }).click();
    await question("Инвентарь на месте").getByRole("button", { name: "Да", exact: true }).click();
    await shot(page, "10-fill-violation.png");
    await page.click("[data-own-journal-fill-save]");
    await page.waitForTimeout(800);
    check("fill.comment-required", (await page.locator("[data-own-journal-fill]").count()) === 1 && (await page.locator('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]').count()) === 0, "без комментария запись не сохраняется");
    await question("Пол чистый").locator("textarea").first().fill("Разлита вода у мойки, убрали");
    await page.click("[data-own-journal-fill-save]");
    await page.waitForSelector("[data-own-journal-fill]", { state: "detached", timeout: 30000 });
    await page.waitForSelector('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]', { timeout: 30000 });
    const row = page.locator('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]').first();
    const rowText = (await row.innerText()).replace(/\s+/g, " ");
    check("page.record-on-sheet", rowText.includes("31") && rowText.includes("Нет") && rowText.includes("Разлита вода"), rowText);
    check("page.violations-red", (await row.locator('[data-violation="true"]').count()) === 2, `${await row.locator('[data-violation="true"]').count()} клетки`);
    await shot(page, "11-journal-filled.png");

    await page.emulateMedia({ media: "print" });
    const printed = await page.evaluate(() => ({
      toolbar: [...document.querySelectorAll("[data-own-journal-fill-open], [data-own-journal-print]")].every((node) => node.getBoundingClientRect().height === 0),
      sheet: (document.querySelector("[data-own-journal-sheet]")?.getBoundingClientRect().height ?? 0) > 0,
    }));
    check("print.sheet-only", printed.toolbar && printed.sheet, JSON.stringify(printed));
    await shot(page, "12-journal-print.png", { fullPage: true });
    await page.emulateMedia({ media: null });

    // тёмная тема
    // The cabinet keeps the theme of this device in localStorage and in a cookie (`site-theme.tsx`).
    const useTheme = async (theme) => {
      await page.evaluate((value) => {
        window.localStorage.setItem("wesetup-app-theme", value);
        window.localStorage.setItem("wesetup-theme-mode", value);
        window.localStorage.setItem("wesetup-theme-auto-schedule", "0");
        document.cookie = `wesetup-theme=${value}; Path=/; Max-Age=86400; SameSite=Lax`;
      }, theme);
    };
    const darkOn = () => page.locator('.app-shell[data-app-theme="dark"]').count();
    const journalUrl = page.url();
    await useTheme("dark");
    await page.reload({ waitUntil: "networkidle" });
    check("dark.theme-on", (await darkOn()) > 0);
    await shot(page, "13-journal-dark.png");
    await page.click("[data-own-journal-fill-open]");
    await page.waitForSelector("[data-own-journal-fill]");
    await page.waitForTimeout(500);
    await shot(page, "13-fill-dark.png");
    await page.keyboard.press("Escape");
    await page.goto(`${journalUrl.split("?")[0]}/edit`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-own-journal-builder]");
    await page.locator("[data-own-criterion]").first().click();
    await page.waitForTimeout(900);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "13-builder-dark.png");
    await page.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    await shot(page, "13-list-dark.png");
    await page.goto(`${BASE}/journals/points`, { waitUntil: "networkidle" });
    await shot(page, "13-points-dark.png");
    await useTheme("light");
    await page.goto(journalUrl, { waitUntil: "networkidle" });
    check("dark.theme-off", (await darkOn()) === 0);

    // ---------------------------------------------------------------- входы
    await page.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    check("list.card", (await page.locator(`[data-own-journal-card="${journalId}"]`).count()) === 1);
    await shot(page, "14-list-with-journal.png");

    await page.goto(`${BASE}/journals`, { waitUntil: "networkidle" });
    check("entry.all-journals-strip", (await page.locator(`[data-own-journals-strip] [data-own-journal-link="${journalId}"]`).count()) === 1);
    await shot(page, "15-all-journals.png");
    await page.locator('input[type="search"], input[placeholder]').first().fill("ъъъ такого журнала нет");
    await page.waitForTimeout(600);
    check("entry.empty-search", (await page.locator("[data-motion-empty] [data-own-journal-create]").count()) === 1);

    await page.goto(`${BASE}/journals/points`, { waitUntil: "networkidle" });
    check("entry.points-header", (await page.locator("[data-point-journals-page] [data-own-journal-create]").count()) >= 1);
    check("entry.points-chip", (await page.locator(`[data-point-own-journal="${journalId}"]`).count()) >= 1);
    await page.locator("[data-point-journals-add]").first().click();
    await page.waitForSelector('[data-search-pick="point-journals"]');
    check("entry.points-picker-first-row", (await page.locator("[data-pick-item]").first().getAttribute("data-pick-item")) === "own:new");
    await page.waitForTimeout(600);
    await shot(page, "16-points-picker.png");
    await page.keyboard.press("Escape");
    await shot(page, "17-points.png");

    await page.goto(`${BASE}/settings/sections/journals`, { waitUntil: "networkidle" });
    check("entry.journal-settings", (await page.locator("[data-own-journals-strip] [data-own-journal-create]").count()) === 1);

    // «Сделать журналом» у чек-листа организации
    const made = await post("/api/checklists/templates", {
      title: `Чек-лист для журнала ${Date.now().toString(36)}`,
      definition: {
        description: "",
        sections: [{ id: "s1", title: "Зал", categories: [{ id: "c1", title: "Зал", questions: [{ id: "q1", title: "Столы чистые", type: "yes_no", weight: 1, required: true, active: true, options: [] }] }] }],
      },
    });
    if (made.status === 200 || made.status === 201) {
      await page.goto(`${BASE}/checklists/templates`, { waitUntil: "networkidle" });
      const button = page.locator("[data-org-template] [data-own-journal-create]").first();
      check("entry.checklist-make-journal", (await button.count()) === 1, (await button.count()) ? (await button.innerText()).trim() : "");
      await button.click();
      await page.waitForSelector('[data-own-journal-wizard="details"]');
      check("entry.checklist-prefills-name", (await page.inputValue("[data-own-journal-name]")).startsWith("Чек-лист для журнала"));
      await shot(page, "18-checklist-make-journal.png");
      await page.keyboard.press("Escape");
      const listed = await api("/api/checklists/templates");
      check("model.checklists-hide-journals", !(listed.body?.templates ?? []).some((item) => item.id === journalId));
    } else {
      check("entry.checklist-make-journal", false, `не создался чек-лист: ${made.status} ${JSON.stringify(made.body).slice(0, 200)}`);
    }

    // ---------------------------------------------------------------- журнал из Excel
    // Мастер: «Из файла Excel» — скачиваем образец, отдаём его же, получаем журнал со структурой из файла.
    await page.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    await page.locator('[data-own-journal-create="open"]').first().click();
    await page.waitForSelector('[data-own-journal-wizard="start"]');
    await page.click('[data-own-journal-start="file"]');
    const samplePath = path.join(require("node:os").tmpdir(), `own-journal-sample-${Date.now()}.xlsx`);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.getByRole("button", { name: /образец|пример/i }).first().click()]);
    await download.saveAs(samplePath);
    check("excel.sample-downloads", fs.statSync(samplePath).size > 1000, `${fs.statSync(samplePath).size} байт`);
    await page.locator('[data-own-journal-wizard="start"] input[type="file"]').setInputFiles(samplePath);
    await page.waitForSelector('[data-own-journal-wizard="details"]', { timeout: 30000 });
    const fromFile = `${JOURNAL} из Excel`;
    await page.fill("[data-own-journal-name]", fromFile);
    await Promise.all([page.waitForURL(/\/journals\/own\/[^/]+\/edit/, { timeout: 60000 }), page.click("[data-own-journal-submit]")]);
    await page.waitForSelector("[data-own-journal-builder]");
    await page.waitForLoadState("networkidle");
    const fileCriteria = (await criteria(page)).length;
    check("excel.journal-built-from-file", fileCriteria >= 2 && (await page.inputValue("[data-own-builder-title]")) === fromFile, `${fileCriteria} критериев`);
    await shot(page, "30-builder-from-excel.png");
    fs.rmSync(samplePath, { force: true });

    // ---------------------------------------------------------------- журнал на объектах
    // Компания с двумя объектами и своим набором журналов у каждого: свой журнал добавляют объекту и снимают с него.
    for (const [index, point] of POINTS.entries()) {
      await db.query(
        `insert into "Building" (id, "organizationId", name, kind, "sortOrder", "createdAt", "updatedAt") values ($1, $2, $3, 'point', $4, now(), now()) on conflict (id) do nothing`,
        [point.id, org.id, point.name, 900 + index],
      );
    }
    await db.query(`update "Organization" set "perLocationJournals" = true where id = $1`, [org.id]);
    await page.goto(`${BASE}/journals/points`, { waitUntil: "networkidle" });
    const cardOf = (point) => page.locator(`[data-point-journals-card="${point.id}"]`);
    const chipOn = (point) => cardOf(point).locator(`[data-point-own-journal="${journalId}"]`).count();
    check("points.cards-per-object", (await cardOf(POINTS[0]).count()) === 1 && (await cardOf(POINTS[1]).count()) === 1);
    check("points.journal-on-every-object", (await chipOn(POINTS[0])) === 1 && (await chipOn(POINTS[1])) === 1);
    await cardOf(POINTS[0]).locator(`[data-point-own-journal="${journalId}"] button`).click();
    await cardOf(POINTS[0]).locator(`[data-point-own-journal="${journalId}"]`).waitFor({ state: "detached", timeout: 20000 });
    await page.waitForTimeout(800);
    check("points.remove-from-one-object", (await chipOn(POINTS[0])) === 0 && (await chipOn(POINTS[1])) === 1);
    const afterRemove = await api(`/api/journals/own/${journalId}`);
    check("points.remove-saved", JSON.stringify(afterRemove.body?.journal?.sheet?.buildingIds) === JSON.stringify([POINTS[1].id]), JSON.stringify(afterRemove.body?.journal?.sheet?.buildingIds));
    await shot(page, "23-points-per-object.png");
    await cardOf(POINTS[0]).locator("[data-point-journals-add]").click();
    await page.waitForSelector('[data-search-pick="point-journals"]');
    const items = await page.locator("[data-pick-item]").evaluateAll((nodes) => nodes.slice(0, 2).map((node) => node.getAttribute("data-pick-item")));
    check("points.picker-offers-journal", items[0] === "own:new" && items[1] === `own:${journalId}`, items.join(","));
    await page.waitForTimeout(500);
    await shot(page, "24-points-picker-own.png");
    await page.click(`[data-pick-item="own:${journalId}"]`);
    await cardOf(POINTS[0]).locator(`[data-point-own-journal="${journalId}"]`).waitFor({ timeout: 20000 });
    check("points.add-back", (await chipOn(POINTS[0])) === 1 && (await chipOn(POINTS[1])) === 1);
    // «Создать свой журнал» из окна объекта: объект уже отмечен в мастере.
    await page.waitForTimeout(600);
    await cardOf(POINTS[1]).locator("[data-point-journals-add]").click();
    await page.waitForSelector('[data-search-pick="point-journals"]');
    await page.click('[data-pick-item="own:new"]');
    await page.waitForSelector('[data-own-journal-wizard="start"]');
    await page.locator("[data-own-journal-start]").first().click();
    await page.waitForSelector('[data-own-journal-wizard="details"]');
    const preset = await page.locator('[data-own-journal-wizard="details"] fieldset label').evaluateAll((labels) =>
      labels.map((label) => `${label.textContent.trim()}=${label.querySelector('[role="checkbox"]')?.getAttribute("data-state")}`),
    );
    check(
      "points.wizard-presets-object",
      preset.some((line) => line.startsWith(POINTS[1].name) && line.endsWith("=checked")) && preset.some((line) => line.startsWith(POINTS[0].name) && line.endsWith("=unchecked")),
      preset.join(" | "),
    );
    await page.waitForTimeout(400);
    await shot(page, "25-wizard-object-preset.png");
    await page.keyboard.press("Escape");
    // The journal page in a company with objects: the sheet still opens and takes a record.
    await page.goto(`${BASE}/journals/own/${journalId}`, { waitUntil: "networkidle" });
    check("points.journal-page-opens", (await page.locator("[data-own-journal-sheet]").count()) === 1);
    await dropPoints();

    // ---------------------------------------------------------------- телефон
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ru-RU", storageState: await context.storageState() });
    const mobile = await phone.newPage();
    const overflowOf = () => mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await mobile.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    check("mobile.list-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "26-mobile-list.png") });
    await mobile.goto(`${BASE}/journals/own/${journalId}`, { waitUntil: "networkidle" });
    check("mobile.journal-fits", (await overflowOf()) <= 1 && (await mobile.locator("[data-own-journal-fill-open]").isVisible()), `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "27-mobile-journal.png") });
    await mobile.click("[data-own-journal-fill-open]");
    await mobile.waitForSelector("[data-own-journal-fill]");
    await mobile.waitForTimeout(500);
    check("mobile.fill-opens", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "28-mobile-fill.png") });
    await mobile.keyboard.press("Escape");
    await mobile.goto(`${BASE}/journals/own/${journalId}/edit`, { waitUntil: "networkidle" });
    await mobile.waitForSelector("[data-own-journal-builder]");
    check("mobile.builder-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    const nameWidth = await mobile.locator("[data-own-section-title]").first().evaluate((node) => Math.round(node.getBoundingClientRect().width));
    check("mobile.section-name-readable", nameWidth >= 150, `${nameWidth}px`);
    await mobile.locator("[data-own-criterion-open]").first().click();
    await mobile.waitForTimeout(900);
    check("mobile.editor-fits", (await overflowOf()) <= 1, `${await overflowOf()}px`);
    await mobile.screenshot({ path: path.join(RAW, "29-mobile-builder.png"), fullPage: true });
    await phone.close();

    // ---------------------------------------------------------------- бесплатный тариф
    // Бесплатный тариф: подписки нет, пробные 14 дней от запуска тарифов давно прошли,
    // в работе один сотрудник и один журнал (иначе кабинет сначала просит выбрать, кто остаётся).
    parked = (await db.query(`update "User" set "isActive" = false where "organizationId" = $1 and email <> $2 and "isActive" = true returning id`, [org.id, LOGIN.email])).rows.map((item) => item.id);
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

    const createLocked = await post("/api/journals/own", { title: "Нельзя", sheet: { form: "rows", frequency: "" }, start: { mode: "blank", sectionTitle: "Раздел", questionTitle: "Критерий" } });
    check("free.api-create-402", createLocked.status === 402 && createLocked.body?.code === "billing_feature_locked", `${createLocked.status} ${createLocked.body?.code}`);
    const now = await api(`/api/journals/own/${journalId}`);
    const editLocked = await post(`/api/journals/own/${journalId}`, { title: "Нельзя", definition: now.body.journal.definition, sheet: { form: "rows", frequency: "" }, version: now.body.journal.version }, "PATCH");
    check("free.api-edit-402", editLocked.status === 402 && editLocked.body?.code === "billing_feature_locked", `${editLocked.status} ${editLocked.body?.code}`);
    const fillLocked = await post("/api/checklists/inspections", { templateId: journalId });
    check("free.api-fill-402", fillLocked.status === 402 && fillLocked.body?.code === "billing_feature_locked", `${fillLocked.status} ${fillLocked.body?.code}`);

    await page.goto(`${BASE}/journals/own`, { waitUntil: "networkidle" });
    const lockedButton = page.locator('[data-own-journal-create="locked"]').first();
    check("free.entry-visible-with-caption", (await lockedButton.count()) === 1 && (await lockedButton.locator("[data-own-journal-plan]").innerText()).trim() === "Стандарт");
    await lockedButton.click();
    await page.waitForSelector("[data-own-journal-paywall]");
    check("free.paywall", (await page.getAttribute("[data-own-journal-paywall-choose]", "href")) === "/settings/subscription");
    await shot(page, "19-free-paywall.png");
    await page.keyboard.press("Escape");

    await page.goto(`${BASE}/journals/own/${journalId}`, { waitUntil: "networkidle" });
    check("free.journal-opens", (await page.locator('[data-own-sheet-table="rows"] tbody tr[data-own-sheet-row]').count()) === 1);
    check("free.read-only-strip", (await page.locator("[data-own-journal-readonly]").count()) === 1);
    await shot(page, "20-free-journal.png");
    await page.click('[data-own-journal-fill-open="locked"]');
    await page.waitForSelector("[data-own-journal-paywall]");
    check("free.fill-opens-paywall", true);
    await page.keyboard.press("Escape");
    await page.click('[data-own-journal-edit="locked"]');
    await page.waitForSelector("[data-own-journal-paywall]");
    check("free.edit-opens-paywall", true);
    await page.keyboard.press("Escape");
    await page.goto(`${BASE}/journals/own/${journalId}/edit`, { waitUntil: "networkidle" });
    check("free.builder-closed", (await page.locator("[data-own-journal-builder-locked]").count()) === 1 && (await page.locator("[data-own-journal-builder]").count()) === 0);
    await shot(page, "21-free-builder.png");
    // The page the owner named: on the free tariff the entry stays visible and says which tariff opens it.
    await page.goto(`${BASE}/journals/points`, { waitUntil: "networkidle" });
    const pointsLocked = page.locator('[data-point-journals-page] [data-own-journal-create="locked"]').first();
    check("free.points-entry-with-caption", (await pointsLocked.count()) === 1 && (await pointsLocked.locator("[data-own-journal-plan]").innerText()).trim() === "Стандарт");
    await pointsLocked.click();
    await page.waitForSelector("[data-own-journal-paywall]");
    check("free.points-paywall", true);
    await page.waitForTimeout(500);
    await shot(page, "22-free-points.png");
    await page.keyboard.press("Escape");

    // The sign-in page (not part of this task) prints a React development warning about its inline script;
    // expected refusals (402 tariff, 409 edit conflict) show up as "Failed to load resource".
    const ownErrors = consoleErrors.filter((line) => !line.startsWith("/login:") && !/favicon|Failed to load resource/i.test(line));
    check("console.no-page-errors", ownErrors.length === 0, ownErrors.slice(0, 5).join(" | "));
  } catch (error) {
    check("run.completed", false, error && error.stack ? error.stack.split("\n").slice(0, 4).join(" ") : String(error));
    await shot(page, "99-failure.png").catch(() => undefined);
  } finally {
    await restore();
    await db.end();
    await browser.close();
  }

  const failed = checks.filter((item) => !item.ok);
  fs.writeFileSync(path.join(RAW, "browser-pass.json"), `${JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), passed: checks.length - failed.length, failed: failed.length, checks }, null, 2)}\n`);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
