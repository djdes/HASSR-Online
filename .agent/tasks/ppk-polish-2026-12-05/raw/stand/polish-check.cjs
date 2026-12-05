/*
 * Live check of the PPK polish (spec ppk-polish-2026-12-05, AC1–AC6, AC10) against the local stand
 * (next start on :3005, local haccp_smoke DB). Never runs against production.
 *
 *   source stand-env.sh && node polish-check.cjs <data.json> <out-dir> <fill-all.ts>
 *
 * The same script runs first on the master build (expected to fail AC1–AC5) and then on the final build.
 * <fill-all.ts> is the stand-only seeding script of the previous task (kept outside the repository): it fills
 * every PPK item for AC6 and resets the PPK afterwards.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const BASE = process.env.STAND_URL || "http://localhost:3005";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("local stand only");
const DB_URL = (process.env.DATABASE_URL || "").split("?")[0];
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(DB_URL)) throw new Error("local database only");

const DATA_FILE = process.argv[2];
const data = JSON.parse(readFileSync(DATA_FILE, "utf8"));
const OUT = process.argv[3];
const FILL_ALL = process.argv[4];
const SHOTS = path.join(OUT, "screens");
mkdirSync(SHOTS, { recursive: true });

const results = [];
let failed = 0;
function check(label, ok, extra) {
  if (!ok) failed += 1;
  results.push({ label, ok: Boolean(ok), ...(extra !== undefined ? { extra } : {}) });
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${extra !== undefined ? ` — ${typeof extra === "string" ? extra : JSON.stringify(extra)}` : ""}`);
}
/** A failing step is recorded and the run goes on with the next one. */
async function step(label, fn) {
  console.log(`\n── ${label}`);
  try {
    await fn();
  } catch (error) {
    check(`${label}: шаг без исключений`, false, String(error?.stack || error).slice(0, 400));
  }
}

const NOISE = /Download the React DevTools|favicon|Third-party cookie|translation-overrides/i;
/** AC3 cuts the statuses request on purpose: the browser logs each cut request once. */
let expectedCuts = 0;
function watchErrors(page, bag) {
  page.on("pageerror", (error) => bag.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || NOISE.test(message.text())) return;
    if (expectedCuts > 0 && /ERR_FAILED/.test(message.text())) {
      expectedCuts -= 1;
      return;
    }
    bag.push(`console: ${message.text().slice(0, 300)}`);
  });
}

/** The login form works after hydration; a click before it submits the form natively and stays on /login. */
const hydratedLogin = (page) =>
  page.waitForFunction(
    () => {
      const button = document.querySelector('button[type="submit"]');
      return Boolean(button) && Object.keys(button).some((key) => key.startsWith("__reactProps"));
    },
    null,
    { timeout: 60_000 },
  );

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 180_000 });
  await hydratedLogin(page);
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

async function newContext(browser, { mobile = false, theme = "light", storageState } = {}) {
  const options = mobile
    ? { ...devices["iPhone 13"], locale: "ru-RU" }
    : { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, locale: "ru-RU" };
  const context = await browser.newContext({ ...options, ...(storageState ? { storageState } : {}) });
  await context.addCookies([{ name: "wesetup-theme", value: theme, url: BASE }]);
  await context.addInitScript(themeInit(theme));
  return context;
}

const OVERVIEW = "/production-control";
const STATUSES = "/api/production-control/structure/statuses";
const TEXT_ITEM = "1-9"; // «Основные понятия и определения», раздел 1 — самое длинное название раздела
const TEAM_ITEM = "2-2"; // положение о группе ХАССП: блок «Состав группы ХАССП» со ссылками
const LAB_ITEM = "3-6"; // лабораторный контроль: внизу обзора, «Открыть раздел» ведёт на страницу раздела
const TEAM_PATH = "/production-control/haccp/team";
const EDIT_TEAM = "Изменить состав";
const itemPath = (id) => `/production-control/item/${id}`;

// A closed window leaves an inert, aria-hidden copy for its exit animation (`motion-presence.ts`).
const LIVE = ":not([data-motion-ghost]):not([data-motion-ghost] *)";
const confirmBox = (page) => page.locator(`[aria-labelledby="confirm-dialog-title"]${LIVE}`);
const dialogOf = (page) => page.locator(`[data-ppk-item-dialog]${LIVE}`);
const searchInput = (page) => page.locator('[data-ppk-search] input[type="search"]');
const pathOf = (page) => new URL(page.url()).pathname;

async function streamed(page) {
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'), null, { timeout: 60_000 });
}
async function shot(page, name, fullPage = false) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}
async function openOverview(page, search = "") {
  await page.goto(`${BASE}${OVERVIEW}${search}`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  // Hydrated: the filter buttons answer clicks.
  await page.waitForFunction(() => {
    const button = document.querySelector("[data-ppk-filter]");
    return Boolean(button) && Object.keys(button).some((key) => key.startsWith("__reactProps"));
  }, null, { timeout: 60_000 });
}
/** Opens the item window from the overview link and waits for its content. */
async function openItemWindow(page, id, contentSelector) {
  await page.locator(`[data-ppk-item="${id}"]`).click();
  await page.waitForURL((url) => url.pathname === itemPath(id), { timeout: 60_000 });
  await dialogOf(page).waitFor({ timeout: 60_000 });
  if (contentSelector) await dialogOf(page).locator(contentSelector).first().waitFor({ timeout: 60_000 });
}
async function statusChip(scope, timeout = 30_000) {
  const chip = scope.locator("[data-ppk-item-status]");
  await chip.first().waitFor({ timeout }).catch(() => undefined);
  if ((await chip.count()) === 0) return null;
  return { status: await chip.first().getAttribute("data-ppk-item-status"), text: (await chip.first().innerText()).trim() };
}
async function closeWindowByEscape(page) {
  await page.keyboard.press("Escape");
  await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
  await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
}
/** Hydrated text editor: typing reaches React (the unsaved guard listens to its state). */
async function hydratedTextarea(scope) {
  const area = scope.locator("[data-ppk-text] textarea").first();
  await area.waitFor({ timeout: 60_000 });
  await area.evaluate(
    (node) =>
      new Promise((resolve, reject) => {
        const started = Date.now();
        const tick = () => {
          if (Object.keys(node).some((key) => key.startsWith("__reactProps"))) return resolve(true);
          if (Date.now() - started > 60_000) return reject(new Error("textarea not hydrated"));
          setTimeout(tick, 100);
        };
        tick();
      }),
  );
  return area;
}

/**
 * Where the parts of the window header are: what the sticky header holds, how tall it is, how many lines
 * the section takes, and the gaps between section, title, description and the status row.
 */
async function headerLayout(page) {
  return dialogOf(page).evaluate((dialog) => {
    const head = dialog.querySelector('[data-slot="dialog-header"]');
    const title = dialog.querySelector('[data-slot="dialog-title"]');
    const section = dialog.querySelector("[data-ppk-item-section]");
    const description = dialog.querySelector('[data-slot="dialog-description"]');
    const status = dialog.querySelector("[data-ppk-item-status-slot]");
    const pager = dialog.querySelector("[data-ppk-item-pager]");
    const copy = dialog.querySelector("[data-ppk-item-copy-link]");
    const rect = (node) => node.getBoundingClientRect();
    const r = Math.round;
    const style = head ? getComputedStyle(head) : null;
    const sectionStyle = section ? getComputedStyle(section) : null;
    const lineHeight = sectionStyle ? parseFloat(sectionStyle.lineHeight) || parseFloat(sectionStyle.fontSize) * 1.5 : 0;
    const alpha = (css) => {
      const parts = (css || "").match(/[\d.]+/g) || [];
      return parts.length >= 4 ? Number(parts[3]) : parts.length === 3 ? 1 : 0;
    };
    const inside = (node) => Boolean(head && node && head.contains(node));
    return {
      sticky: style?.position === "sticky",
      headerOpaque: style ? alpha(style.backgroundColor) === 1 : false,
      headerHeight: head ? r(rect(head).height) : null,
      sheetHeight: r(rect(dialog).height),
      sectionLines: section && lineHeight ? r(rect(section).height / lineHeight) : null,
      // Cut with an ellipsis: one long line (`truncate`) or wrapped lines past the first (`line-clamp-1`).
      sectionCut: section ? section.scrollWidth > section.clientWidth || section.scrollHeight > section.clientHeight + 1 : null,
      inHeader: {
        section: inside(section),
        title: inside(title),
        description: inside(description),
        status: inside(status),
        pager: inside(pager),
        copy: inside(copy),
      },
      gaps: {
        sectionToTitle: section && title ? r(rect(title).top - rect(section).bottom) : null,
        titleToDescription: title && description ? r(rect(description).top - rect(title).bottom) : null,
        descriptionToStatus: description && status ? r(rect(status).top - rect(description).bottom) : null,
      },
    };
  });
}
/** The window is not wider than its box: no sideways scroll, the status row and the pager fit on the screen. */
async function windowWidth(page) {
  return dialogOf(page).evaluate((dialog) => {
    const fits = (selector) => {
      const node = dialog.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    };
    return {
      sideways: dialog.scrollWidth - dialog.clientWidth,
      pagerFits: fits("[data-ppk-item-pager]"),
      descriptionFits: fits('[data-slot="dialog-description"]'),
      textFits: fits("[data-ppk-text] textarea"),
    };
  });
}
/** Scrolls the window content and reports what moved with it and where the sticky header stayed. */
async function scrollWindow(page, by = 200) {
  return dialogOf(page).evaluate(async (dialog, wanted) => {
    const head = dialog.querySelector('[data-slot="dialog-header"]');
    const description = dialog.querySelector('[data-slot="dialog-description"]');
    const status = dialog.querySelector("[data-ppk-item-status-slot]");
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    dialog.scrollTop = 0;
    await frame();
    const top = (node) => node.getBoundingClientRect().top;
    const before = { description: top(description), status: top(status) };
    const amount = Math.min(wanted, dialog.scrollHeight - dialog.clientHeight);
    dialog.scrollTop = amount;
    await frame();
    const sheet = dialog.getBoundingClientRect().top;
    return {
      by: amount,
      descriptionMoved: Math.round(before.description - top(description)),
      statusMoved: Math.round(before.status - top(status)),
      headerTopInSheet: Math.round(top(head) - sheet),
    };
  }, by);
}

function fillAll(mode) {
  const out = execFileSync("npx", ["tsx", FILL_ALL, mode, DATA_FILE], {
    cwd: "/home/user/HASSR-Online",
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 600_000,
  }).toString();
  return out.trim().split("\n").slice(-12).join("\n");
}
function sql(query) {
  return execFileSync("psql", [DB_URL, "-tAc", query], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
}
const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium" });
  const errors = [];
  const desk = await newContext(browser);
  const page = await desk.newPage();
  watchErrors(page, errors);
  let storageState;

  await step("вход", async () => {
    await login(page, data.manager);
    check("вход руководителя", !page.url().includes("/login"), page.url());
    storageState = await desk.storageState();
    console.log(`записей ППК до проверки: ${sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)}`)}`);
  });

  // ───────────── AC1: шапка окна ─────────────
  for (const theme of ["light", "dark"]) {
    await step(`AC1: шапка окна пункта ${TEXT_ITEM} на телефоне (${theme})`, async () => {
      const context = await newContext(browser, { mobile: true, theme, storageState });
      const phone = await context.newPage();
      watchErrors(phone, errors);
      await openOverview(phone);
      await openItemWindow(phone, TEXT_ITEM, "[data-ppk-text]");
      await statusChip(dialogOf(phone));
      await phone.waitForTimeout(700); // the sheet finishes sliding up
      const layout = await headerLayout(phone);
      console.log(JSON.stringify(layout));
      check(`AC1 телефон (${theme}): закреплены только раздел и название`, layout.sticky && layout.inHeader.section && layout.inHeader.title && !layout.inHeader.description && !layout.inHeader.status && !layout.inHeader.pager && !layout.inHeader.copy, layout.inHeader);
      check(`AC1 телефон (${theme}): раздел — одна строка`, layout.sectionLines === 1, { lines: layout.sectionLines, cut: layout.sectionCut });
      check(`AC1 телефон (${theme}): закреплённая шапка не выше 150 px`, layout.headerHeight !== null && layout.headerHeight <= 150, { header: layout.headerHeight, sheet: layout.sheetHeight });
      check(`AC1 телефон (${theme}): у закреплённой шапки непрозрачный фон`, layout.headerOpaque);
      const width = await windowWidth(phone);
      check(`AC1 телефон (${theme}): окно не шире экрана — описание, листание и поле текста помещаются`, width.sideways <= 1 && width.pagerFits && width.descriptionFits && width.textFits, width);
      await shot(phone, `ac1-window-${TEXT_ITEM}-phone-${theme}-top`);
      const scrolled = await scrollWindow(phone, 200);
      console.log(JSON.stringify(scrolled));
      check(`AC1 телефон (${theme}): описание и строка статуса уезжают при прокрутке, шапка остаётся наверху`, scrolled.by >= 150 && Math.abs(scrolled.descriptionMoved - scrolled.by) <= 2 && Math.abs(scrolled.statusMoved - scrolled.by) <= 2 && scrolled.headerTopInSheet >= -1 && scrolled.headerTopInSheet <= 2, scrolled);
      await shot(phone, `ac1-window-${TEXT_ITEM}-phone-${theme}-scrolled`);
      await context.close();
    });
  }

  await step(`AC1: шапка окна пункта ${TEXT_ITEM} на компьютере`, async () => {
    await openOverview(page);
    await openItemWindow(page, TEXT_ITEM, "[data-ppk-text]");
    await statusChip(dialogOf(page));
    await page.waitForTimeout(500);
    const layout = await headerLayout(page);
    console.log(JSON.stringify(layout));
    const { sectionToTitle, titleToDescription, descriptionToStatus } = layout.gaps;
    check("AC1 компьютер: описание не дальше 12 px под названием", titleToDescription !== null && titleToDescription >= 0 && titleToDescription <= 12, layout.gaps);
    check("AC1 компьютер: порядок прежний — раздел, название, описание, строка статуса", sectionToTitle >= 0 && titleToDescription >= 0 && descriptionToStatus >= 0, layout.gaps);
    const width = await windowWidth(page);
    check("AC1 компьютер: окно не шире своей рамки", width.sideways <= 1 && width.pagerFits && width.descriptionFits && width.textFits, width);
    await shot(page, `ac1-window-${TEXT_ITEM}-desktop-light`);
    await closeWindowByEscape(page);
  });

  // ───────────── AC2: ссылки панелей ─────────────
  await step(`AC2: «${EDIT_TEAM}» в окне ${TEAM_ITEM} с несохранённым текстом`, async () => {
    await openOverview(page);
    await openItemWindow(page, TEAM_ITEM, "[data-ppk-text]");
    const dlg = dialogOf(page);
    const area = await hydratedTextarea(dlg);
    const link = dlg.getByRole("link", { name: EDIT_TEAM, exact: true });
    await link.waitFor({ timeout: 30_000 });
    const original = await area.inputValue();
    await area.fill(`${original}\nПравка для проверки`);
    await page.waitForTimeout(200);
    await link.click();
    const asked = await confirmBox(page).waitFor({ timeout: 5_000 }).then(() => true, () => false);
    check(`AC2 окно: «${EDIT_TEAM}» спрашивает «Закрыть без сохранения?»`, asked && /Закрыть без сохранения\?/.test(await confirmBox(page).innerText()), asked ? undefined : `вопроса нет, адрес ${pathOf(page)}`);
    if (!asked) return;
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await confirmBox(page).waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForTimeout(400);
    check("AC2 окно: «Остаться» — окно и текст на месте", pathOf(page) === itemPath(TEAM_ITEM) && (await dlg.isVisible()) && (await area.inputValue()).endsWith("Правка для проверки"), pathOf(page));
    await link.click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    await confirmBox(page).getByRole("button", { name: "Не сохранять", exact: true }).click();
    await page.waitForURL((url) => url.pathname === TEAM_PATH, { timeout: 60_000 }).catch(() => undefined);
    await dlg.waitFor({ state: "detached", timeout: 30_000 }).catch(() => undefined);
    check("AC2 окно: «Не сохранять» — переход к составу группы, окна нет", pathOf(page) === TEAM_PATH && (await dlg.count()) === 0, pathOf(page));
  });

  await step(`AC2: «${EDIT_TEAM}» в окне ${TEAM_ITEM} без изменений`, async () => {
    await openOverview(page);
    await openItemWindow(page, TEAM_ITEM, "[data-ppk-text]");
    await hydratedTextarea(dialogOf(page));
    await dialogOf(page).getByRole("link", { name: EDIT_TEAM, exact: true }).click();
    await page.waitForURL((url) => url.pathname === TEAM_PATH, { timeout: 60_000 }).catch(() => undefined);
    check("AC2 окно: без изменений — переход без вопроса", pathOf(page) === TEAM_PATH && (await confirmBox(page).count()) === 0, pathOf(page));
  });

  await step(`AC2: «${EDIT_TEAM}» на странице ${TEAM_ITEM}`, async () => {
    await page.goto(`${BASE}${itemPath(TEAM_ITEM)}`, { waitUntil: "load", timeout: 120_000 });
    await streamed(page);
    const view = page.locator(`[data-ppk-item-page="${TEAM_ITEM}"]`);
    const area = await hydratedTextarea(view);
    const link = view.getByRole("link", { name: EDIT_TEAM, exact: true });
    const original = await area.inputValue();
    await area.fill(`${original}\nПравка на странице`);
    await page.waitForTimeout(200);
    let native = null;
    const onDialog = async (dialog) => {
      native = dialog.type();
      await dialog.accept();
    };
    page.on("dialog", onDialog);
    await link.click();
    const asked = await confirmBox(page).waitFor({ timeout: 5_000 }).then(() => true, () => false);
    check(`AC2 страница: «${EDIT_TEAM}» спрашивает «Закрыть без сохранения?»`, asked && /Закрыть без сохранения\?/.test(await confirmBox(page).innerText()), asked ? undefined : `вопроса нет, адрес ${pathOf(page)}`);
    if (asked) {
      await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
      await confirmBox(page).waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForTimeout(400);
      check("AC2 страница: «Остаться» — та же страница, текст на месте", pathOf(page) === itemPath(TEAM_ITEM) && (await area.inputValue()).endsWith("Правка на странице"), pathOf(page));
      await link.click();
      await confirmBox(page).waitFor({ timeout: 10_000 });
      await confirmBox(page).getByRole("button", { name: "Не сохранять", exact: true }).click();
      await page.waitForURL((url) => url.pathname === TEAM_PATH, { timeout: 60_000 }).catch(() => undefined);
      check("AC2 страница: «Не сохранять» — переход к составу группы без второго вопроса браузера", pathOf(page) === TEAM_PATH && native === null, { path: pathOf(page), native });
    }
    page.off("dialog", onDialog);
  });

  await step(`AC2: «${EDIT_TEAM}» на странице ${TEAM_ITEM} без изменений`, async () => {
    await page.goto(`${BASE}${itemPath(TEAM_ITEM)}`, { waitUntil: "load", timeout: 120_000 });
    await streamed(page);
    const view = page.locator(`[data-ppk-item-page="${TEAM_ITEM}"]`);
    await hydratedTextarea(view);
    await view.getByRole("link", { name: EDIT_TEAM, exact: true }).click();
    await page.waitForURL((url) => url.pathname === TEAM_PATH, { timeout: 60_000 }).catch(() => undefined);
    check("AC2 страница: без изменений — переход без вопроса", pathOf(page) === TEAM_PATH && (await confirmBox(page).count()) === 0, pathOf(page));
  });

  // ───────────── AC3: статус при ошибке сети ─────────────
  await step("AC3: статус в шапке, когда перечитать статусы не удалось", async () => {
    await openOverview(page);
    await openItemWindow(page, TEXT_ITEM, "[data-ppk-text]");
    const before = await statusChip(dialogOf(page));
    check("AC3: до обрыва статус в шапке есть", before !== null, before);
    const statuses = (url) => url.pathname === STATUSES;
    const cut = (route) => route.abort("failed");
    await page.route(statuses, cut);
    expectedCuts = 2;
    await page.evaluate(() => window.dispatchEvent(new Event("ppk:changed")));
    const gone = await page
      .waitForFunction(() => !document.querySelector("[data-ppk-item-dialog] [data-ppk-item-status]"), null, { timeout: 5_000 })
      .then(() => true, () => false);
    check("AC3: запрос статусов оборван — после ppk:changed статуса в шапке нет", gone, gone ? undefined : await statusChip(dialogOf(page), 1_000));
    await page.unroute(statuses, cut);
    await page.waitForTimeout(300);
    expectedCuts = 0;
    await page.evaluate(() => window.dispatchEvent(new Event("ppk:changed")));
    const back = await statusChip(dialogOf(page), 10_000);
    check("AC3: сеть вернулась — после ppk:changed статус снова есть", back !== null && back.status === before?.status, back);
    await closeWindowByEscape(page);
  });

  // ───────────── AC4: адрес после окна ─────────────
  await step("AC4: адрес догоняет поиск после закрытия окна", async () => {
    await openOverview(page);
    // Next pushes the item address when the window opens: remember what the address was right before it.
    await page.evaluate(() => {
      window.__ppkPushes = [];
      const push = window.history.pushState;
      window.history.pushState = function (state, unused, url) {
        window.__ppkPushes.push({ from: window.location.pathname + window.location.search, to: String(url) });
        return push.apply(this, [state, unused, url]);
      };
    });
    const text = "понятия";
    const target = (url) => url.pathname === itemPath(TEXT_ITEM);
    // The window's server answer is held until the search is typed, then let through at once: the
    // window opens well within the 250 ms after the last keystroke, before the address is written.
    let ready;
    const fetched = new Promise((resolve) => (ready = resolve));
    let release;
    const released = new Promise((resolve) => (release = resolve));
    const hold = async (route) => {
      if (!route.request().headers()["rsc"]) return route.fallback();
      const response = await route.fetch();
      ready(true);
      await released;
      await route.fulfill({ response });
    };
    await page.route(target, hold);
    await page.locator(`[data-ppk-item="${TEXT_ITEM}"]`).click();
    const got = await Promise.race([fetched, page.waitForTimeout(60_000).then(() => false)]);
    await searchInput(page).fill(text);
    release();
    await page.waitForURL(target, { timeout: 60_000 });
    await dialogOf(page).waitFor({ timeout: 60_000 });
    await page.unroute(target, hold);
    const pushes = await page.evaluate(() => window.__ppkPushes);
    const opened = [...pushes].reverse().find((entry) => entry.to.includes(itemPath(TEXT_ITEM)));
    check("AC4: пункт открыт раньше, чем адрес обновился (при открытии в адресе ещё нет q)", got && Boolean(opened) && !/[?&]q=/.test(opened.from), { held: got, opened });
    await page.waitForTimeout(500); // the address timer fires while the window is open
    // Closed with the cross, not Esc: here the focus is still in the search field behind the window (the
    // search was typed after the click), and Esc in the search field clears it (`SearchField`) while it
    // closes the window. After a real click the focus is on the item link.
    await dialogOf(page).locator('[data-slot="dialog-close"]').click();
    await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
    await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForTimeout(800);
    const url = new URL(page.url());
    check("AC4: после закрытия окна поиск в поле на месте", (await searchInput(page).inputValue()) === text, await searchInput(page).inputValue());
    check("AC4: после закрытия окна в адресе q=«понятия»", url.searchParams.get("q") === text, `${url.pathname}${decodeURIComponent(url.search)}`);
    await searchInput(page).fill("");
    await page.waitForTimeout(600);
  });

  // ───────────── AC5: сворачивание во время поиска ─────────────
  await step("AC5: кнопка раздела во время поиска", async () => {
    await openOverview(page);
    const toggles = page.locator("[data-ppk-section-toggle]");
    const states = () =>
      toggles.evaluateAll((nodes) => nodes.map((node) => `${node.getAttribute("data-ppk-section-toggle")}:${node.getAttribute("aria-expanded")}`));
    const firstKey = await toggles.first().getAttribute("data-ppk-section-toggle");
    const first = page.locator(`[data-ppk-section-toggle="${firstKey}"]`);
    if ((await first.getAttribute("aria-expanded")) === "true") await first.click();
    await page.waitForTimeout(300);
    const before = await states();
    check("AC5: до поиска первый раздел свёрнут", before[0] === `${firstKey}:false`, before);
    await searchInput(page).fill("о");
    await page.waitForTimeout(400);
    const during = await toggles.evaluateAll((nodes) =>
      nodes.map((node) => ({ key: node.getAttribute("data-ppk-section-toggle"), disabled: node.disabled, expanded: node.getAttribute("aria-expanded") })),
    );
    check("AC5: во время поиска кнопки разделов недоступны (как «Свернуть все»)", during.length > 0 && during.every((entry) => entry.disabled), during);
    check("AC5: во время поиска найденное показано и в свёрнутом разделе", during.find((entry) => entry.key === firstKey)?.expanded === "true", during);
    await first.click({ force: true, timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    await searchInput(page).fill("");
    await page.waitForTimeout(500);
    const after = await states();
    check("AC5: после сброса поиска разделы свёрнуты так же, как до него", JSON.stringify(after) === JSON.stringify(before), { before, after });
    if ((await first.getAttribute("aria-expanded")) === "false") await first.click();
    await page.waitForTimeout(300);
  });

  // ───────────── AC10: «Открыть раздел» из окна ─────────────
  await step(`AC10: «Открыть раздел» из окна пункта ${LAB_ITEM} над прокрученным обзором`, async () => {
    await openOverview(page);
    await page.locator(`[data-ppk-item="${LAB_ITEM}"]`).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 200));
    await page.waitForTimeout(300);
    const overview = await page.evaluate(() => Math.round(window.scrollY));
    await openItemWindow(page, LAB_ITEM);
    const sectionLink = dialogOf(page).locator("[data-ppk-item-section-link]");
    await sectionLink.waitFor({ timeout: 30_000 });
    const href = await sectionLink.getAttribute("href");
    await sectionLink.click();
    await page.waitForURL((url) => url.pathname === href, { timeout: 60_000 });
    await streamed(page);
    await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    const scrollY = await page.evaluate(() => Math.round(window.scrollY));
    check("AC10: обзор под окном прокручен вниз (условие проверки)", overview >= 400, overview);
    check("AC10: «Открыть раздел» — страница раздела открыта с начала", scrollY <= 2, { href, scrollY, overview });
  });

  // ───────────── AC6: «всё заполнено» на телефоне ─────────────
  await step("AC6: снимок «всё заполнено» на телефоне", async () => {
    if (!FILL_ALL || !existsSync(FILL_ALL)) throw new Error("fill-all script is missing");
    console.log(fillAll("fill"));
    const context = await newContext(browser, { mobile: true, theme: "light", storageState });
    const phone = await context.newPage();
    watchErrors(phone, errors);
    await openOverview(phone);
    const card = phone.locator("[data-ppk-program-complete]");
    await card.waitFor({ timeout: 30_000 });
    await card.scrollIntoViewIfNeeded();
    await phone.waitForTimeout(400);
    const inView = await card.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), viewport: window.innerHeight };
    });
    check("AC6: телефон — карточка «Программа заполнена» целиком в кадре", inView.top >= 0 && inView.bottom <= inView.viewport && /Программа заполнена/.test(await card.innerText()), inView);
    await shot(phone, "ac6-overview-all-filled-phone-light");
    await context.close();
  });

  await step("сброс стенда", async () => {
    if (FILL_ALL && existsSync(FILL_ALL)) console.log(fillAll("reset"));
    sql(`delete from "PpkRecord" where "organizationId"=${quote(data.orgId)}`);
    check("стенд сброшен: записей ППК нет", sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)}`) === "0");
  });

  check("нет ошибок в консоли и на странице", errors.length === 0, errors.slice(0, 8));
  await browser.close();
  writeFileSync(path.join(OUT, "polish-check.json"), JSON.stringify({ base: BASE, passed: results.filter((r) => r.ok).length, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(2);
});
