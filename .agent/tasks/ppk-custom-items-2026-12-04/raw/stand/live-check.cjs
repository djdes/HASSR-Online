/*
 * Live check of custom PPK items (spec ppk-custom-items-2026-12-04, AC1–AC8, AC10) against the local
 * stand (next start on :3005, local haccp_smoke DB). Never runs against production.
 *
 *   source stand-env.sh && node live-check.cjs <data.json> <out-dir>
 */
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const BASE = process.env.STAND_URL || "http://localhost:3005";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("local stand only");
const DB_URL = (process.env.DATABASE_URL || "").split("?")[0];
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(DB_URL)) throw new Error("local database only");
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

/** The login form works after hydration; a click before it submits the form natively and stays on /login. */
const hydrated = (page) =>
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
  await hydrated(page);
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

const STRUCTURE = "/api/production-control/structure";
const FILES = "/api/production-control/files";
/** Next matching response; null on timeout (the check then fails instead of crashing). */
const nextResponse = (page, test, timeout = 30_000) => page.waitForResponse(test, { timeout }).catch(() => null);
const structureSave = (page) =>
  nextResponse(page, (r) => r.url().endsWith(STRUCTURE) && ["PUT", "DELETE"].includes(r.request().method()));
const itemSave = (page, id) =>
  nextResponse(page, (r) => r.url().endsWith(`${STRUCTURE}/items/${id}`) && ["PUT", "DELETE"].includes(r.request().method()));
const fileUpload = (page) => nextResponse(page, (r) => r.url().endsWith(FILES) && r.request().method() === "POST", 60_000);
const fileRemove = (page) => nextResponse(page, (r) => r.url().includes(`${FILES}?id=`) && r.request().method() === "DELETE");

const confirmBox = (page) => page.locator('[aria-labelledby="confirm-dialog-title"]');
// The prompt host is a zero-size container: the dialog inside it is the visible part.
const promptBox = (page) => page.locator('[data-testid="prompt-async-host"] [aria-labelledby="prompt-async-title"]');

/**
 * Opens an item menu. A click at machine speed right after the previous menu closed lands in
 * Radix's close animation and is dropped (standard and custom items alike; from ~150 ms on it
 * opens): wait until no menu is mounted, then click and wait for the menu.
 */
async function openMenu(page, trigger) {
  await page.waitForFunction(() => !document.querySelector('[role="menu"]'), null, { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(200);
  await page.locator(trigger).click();
  await page.getByRole("menu").first().waitFor({ timeout: 10_000 });
}

async function menuAction(page, trigger, name) {
  await openMenu(page, trigger);
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/** «Save» of a prompt with an invalid value: nothing is sent, the dialog stays with an error. */
async function refusedPrompt(page, button, error) {
  const sent = nextResponse(page, (r) => r.url().endsWith(STRUCTURE) && r.request().method() === "PUT", 2_000);
  if (!(await button.isDisabled())) await button.click();
  return { sent: (await sent) !== null, error: (await promptBox(page).innerText()).includes(error), disabled: await button.isDisabled(), open: await promptBox(page).isVisible() };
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
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

async function apiLayout(page) {
  const response = await page.request.get(`${BASE}${STRUCTURE}`);
  return { status: response.status(), body: await response.json().catch(() => null) };
}

async function openOverview(page) {
  await page.goto(`${BASE}/production-control`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
}

async function openEditor(page) {
  await page.locator("[data-ppk-structure-edit]").click();
  await page.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
}

async function readiness(page) {
  const text = await page.locator("[data-ppk-readiness] p").first().innerText();
  const match = text.match(/(\d+)\D+(\d+)/);
  return { text, done: Number(match?.[1]), total: Number(match?.[2]) };
}

async function statusLabel(page, id) {
  const dot = page.locator(`[data-ppk-item="${id}"] [role="img"]`).first();
  return (await dot.count()) ? dot.getAttribute("aria-label") : null;
}

async function nextItemId(page) {
  const next = page.locator("[data-ppk-next-item]").first();
  return (await next.count()) ? next.getAttribute("data-ppk-next-item") : null;
}

const fileLinks = (scope, id) => scope.locator(`[data-ppk-folder="item:${id}"] a[href^="${FILES}/"]`);

function sql(query) {
  return execFileSync("psql", [DB_URL, "-tAc", query], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
}
const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const textCount = (id) => sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)} and block='custom-item-text' and singleton like ${quote(`custom-item-text:${id}%`)}`);
const fileCount = (id) => sql(`select count(*) from "KnowledgeDocument" where "organizationId"=${quote(data.orgId)} and folder=${quote(`item:${id}`)}`);
const layoutCount = () => sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)} and "buildingId" is null and block='structure-layout'`);

async function savePdf(page, name) {
  const response = await page.request.get(`${BASE}/api/production-control/program/pdf`, { timeout: 240_000 });
  const file = path.join(OUT, `${name}.pdf`);
  writeFileSync(file, await response.body());
  const text = execFileSync("pdftotext", ["-layout", file, "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
  writeFileSync(path.join(OUT, `${name}.txt`), text);
  const images = execFileSync("pdfimages", ["-list", file], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split("\n").slice(2).filter(Boolean).length;
  const pages = Number(execFileSync("pdfinfo", [file]).toString().match(/Pages:\s+(\d+)/)?.[1] ?? 0);
  return { status: response.status(), text, images, pages };
}

/** A small PNG «scan» rendered by the browser. */
async function makePng(browser, label) {
  const context = await browser.newContext({ viewport: { width: 640, height: 900 } });
  const page = await context.newPage();
  await page.setContent(
    `<body style="margin:0;background:#fff;font:28px sans-serif"><div style="padding:48px"><h1>${label}</h1><p>Подписано руководителем.</p><div style="margin-top:40px;height:420px;border:6px solid #333"></div></div></body>`,
  );
  const png = await page.screenshot({ type: "png" });
  await context.close();
  return png;
}

/** Text colour vs the first opaque background up the tree: relative luminance of both. */
async function contrastOf(locator) {
  return locator.evaluate((element) => {
    const lum = (css) => {
      const [r, g, b] = (css.match(/[\d.]+/g) || ["0", "0", "0"]).slice(0, 3).map((v) => Number(v) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let node = element;
    let background = "rgba(0, 0, 0, 0)";
    while (node && /rgba\(\d+, \d+, \d+, 0\)|transparent/.test(background)) {
      background = getComputedStyle(node).backgroundColor;
      node = node.parentElement;
    }
    const color = getComputedStyle(element).color;
    return { color, background, text: Number(lum(color).toFixed(3)), bg: Number(lum(background).toFixed(3)) };
  });
}

const TITLE_1 = "Программа обучения персонала";
const TITLE_1B = "Программа обучения и аттестации персонала";
const TITLE_2 = "График генеральных уборок";
const TEXT_1 = "Обучение персонала проводится при приёме на работу и далее раз в год.\n\nПосле обучения — проверка знаний и запись в журнале.\n\nОтветственный — технолог.";

(async () => {
  // The repo pins its own Playwright: use the preinstalled Chromium (PW_CHROMIUM overrides).
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium" });
  const errors = [];
  const scan1 = await makePng(browser, "Приказ об обучении персонала");
  const scan2 = await makePng(browser, "Акт генеральной уборки");

  // ─── Desktop, light ───
  const desk = await newContext(browser, { height: 2400 });
  const page = await desk.newPage();
  watchErrors(page, errors);
  await login(page, data.manager);
  check("вход руководителя", !page.url().includes("/login"), page.url());

  // Start from the standard structure without custom items.
  const initial = await apiLayout(page);
  for (const item of initial.body?.layout?.items ?? []) {
    if (item.custom) await page.request.delete(`${BASE}${STRUCTURE}/items/${item.id}`);
  }
  const reset = await page.request.delete(`${BASE}${STRUCTURE}`);
  const start = await apiLayout(page);
  const standardOrder = (start.body?.layout?.items ?? []).map((item) => item.id);
  check("исходно: стандартная структура без своих пунктов, записи нет", reset.status() === 200 && standardOrder.length === 32 && layoutCount() === "0", { reset: reset.status(), items: standardOrder.length });

  await openOverview(page);
  const ready0 = await readiness(page);
  check("обзор: 32 пункта", ready0.total === 32, ready0.text);

  await openEditor(page);
  check("«Добавить пункт» — у каждого раздела, включая «Приложения» (4)", (await page.locator("[data-ppk-edit-add]").count()) === 4, await page.locator("[data-ppk-edit-add]").count());
  const addLook = await page.locator('[data-ppk-edit-add="plan"]').evaluate((element) => {
    const style = getComputedStyle(element);
    return { border: `${style.borderTopWidth} ${style.borderTopStyle}`, background: style.backgroundColor, image: style.backgroundImage };
  });
  check("«Добавить пункт» — мягкая кнопка: без рамки и градиента", (addLook.border.startsWith("0px") || addLook.border.endsWith("none")) && addLook.image === "none", addLook);
  await page.locator('[data-ppk-edit-add="plan"]').scrollIntoViewIfNeeded();
  await shot(page, "01-editor-add-buttons-desktop-light", false);

  // AC1: add a custom item at the end of section 2.
  await page.locator('[data-ppk-edit-add="plan"]').click();
  await promptBox(page).waitFor({ timeout: 10_000 });
  const addDialog = await promptBox(page).innerText();
  check("окно «Новый пункт»: в конец раздела 2", /Новый пункт/.test(addDialog) && /в конец раздела «2\./.test(addDialog), addDialog.slice(0, 220));
  const addButton = promptBox(page).getByRole("button", { name: "Добавить", exact: true });
  await page.locator("#prompt-async-input").fill("   ");
  const emptyAdd = await refusedPrompt(page, addButton, "Введите название пункта");
  check("пустое название: не сохраняется — ошибка, «Добавить» неактивна, окно открыто", !emptyAdd.sent && emptyAdd.error && emptyAdd.disabled && emptyAdd.open, emptyAdd);
  await page.locator("#prompt-async-input").fill("а".repeat(301));
  await page.locator("#prompt-async-input").blur();
  check("длиннее 300 знаков — ошибка, «Добавить» неактивна", /Не длиннее 300 знаков/.test(await promptBox(page).innerText()) && (await addButton.isDisabled()));
  await page.locator("#prompt-async-input").fill(TITLE_1);
  await shot(page, "02-add-item-dialog-desktop-light", false);
  let saved = structureSave(page);
  await addButton.click();
  check("свой пункт добавлен (PUT 200)", (await saved)?.status() === 200);
  const planIds = await sectionIds(page, "plan");
  const C1 = planIds.at(-1);
  check("новый пункт — последним в разделе 2, id c-<12 знаков>", /^c-[a-z0-9]{12}$/.test(C1 ?? ""), planIds.slice(-2));
  check("номер по положению: 2.11", (await rowNumber(page, C1)) === "2.11", await rowNumber(page, C1));
  const row1 = await page.locator(`[data-ppk-edit-item="${C1}"]`).innerText();
  check("строка: своё название и подпись «Свой пункт»", row1.includes(TITLE_1) && /Свой пункт/.test(row1), row1);

  // AC1: second custom item in the appendix.
  await page.locator('[data-ppk-edit-add="appendix"]').click();
  await promptBox(page).waitFor({ timeout: 10_000 });
  await page.locator("#prompt-async-input").fill(TITLE_2);
  saved = structureSave(page);
  await promptBox(page).getByRole("button", { name: "Добавить", exact: true }).click();
  check("второй свой пункт — в «Приложениях» (PUT 200)", (await saved)?.status() === 200);
  const appendixIds = await sectionIds(page, "appendix");
  const C2 = appendixIds.at(-1);
  check("второй пункт — последним в «Приложениях»", /^c-[a-z0-9]{12}$/.test(C2 ?? "") && C2 !== C1, appendixIds.slice(-2));
  const number2 = await rowNumber(page, C2);
  check("номер приложения по положению: № 7", /7/.test(number2), number2);

  // AC3: rename (no «standard name» entry, empty not allowed).
  await openMenu(page, `[data-ppk-edit-item-menu="${C1}"]`);
  const menuText = await page.getByRole("menu").first().innerText();
  check("меню своего пункта: без «Вернуть стандартное название», с «Удалить из программы»", !/стандартное название/i.test(menuText) && /Удалить из программы/.test(menuText), menuText.replace(/\n/g, " | "));
  await page.getByRole("menuitem", { name: "Переименовать", exact: true }).click();
  await promptBox(page).waitFor({ timeout: 10_000 });
  const renameDialog = await promptBox(page).innerText();
  check("переименование своего пункта: своя подсказка", /Так пункт будет называться/.test(renameDialog), renameDialog.slice(0, 220));
  const renameSave = promptBox(page).getByRole("button", { name: "Сохранить", exact: true });
  await page.locator("#prompt-async-input").fill("  ");
  const emptyRename = await refusedPrompt(page, renameSave, "Введите название пункта");
  check("пустое название своего пункта: не сохраняется — ошибка, кнопка неактивна", !emptyRename.sent && emptyRename.error && emptyRename.disabled && emptyRename.open, emptyRename);
  await page.locator("#prompt-async-input").fill(TITLE_1B);
  saved = structureSave(page);
  await renameSave.click();
  check("переименование сохранено (PUT 200)", (await saved)?.status() === 200);
  check("новое название в строке", (await page.locator(`[data-ppk-edit-item="${C1}"]`).innerText()).includes(TITLE_1B));

  // AC3: up / down / move to section via menu / drag.
  saved = structureSave(page);
  await menuAction(page, `[data-ppk-edit-item-menu="${C1}"]`, "Выше");
  await saved;
  check("«Выше»: свой пункт стал 2.10", (await rowNumber(page, C1)) === "2.10", await rowNumber(page, C1));
  saved = structureSave(page);
  await menuAction(page, `[data-ppk-edit-item-menu="${C1}"]`, "Ниже");
  await saved;
  check("«Ниже»: снова 2.11", (await rowNumber(page, C1)) === "2.11", await rowNumber(page, C1));
  await openMenu(page, `[data-ppk-edit-item-menu="${C1}"]`);
  await page.getByRole("menuitem", { name: "Перенести в раздел" }).hover();
  saved = structureSave(page);
  await page.getByRole("menuitem", { name: /^1\. / }).click();
  await saved;
  const primaryIds = await sectionIds(page, "primary");
  check("«Перенести в раздел» 1 — в конец раздела (1.10)", primaryIds.at(-1) === C1 && (await rowNumber(page, C1)) === "1.10", primaryIds.slice(-2));

  /** Mouse drag; `preview` — the section's rows in the order shown just before the drop. */
  async function drag(id, targetId, position, section) {
    const handle = await page.locator(`[data-ppk-edit-handle="${id}"]`).boundingBox();
    const target = await page.locator(`[data-ppk-edit-item="${targetId}"]`).boundingBox();
    const step = target.y > handle.y ? 12 : -12;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + step, { steps: 4 });
    await page.mouse.move(target.x + target.width / 2, target.y + target.height * position, { steps: 25 });
    await page.waitForTimeout(300);
    const preview = await page.evaluate(
      (key) =>
        [...document.querySelectorAll(`[data-ppk-edit-section="${key}"] li[data-ppk-edit-item]`)]
          .map((row) => ({ id: row.getAttribute("data-ppk-edit-item"), top: row.getBoundingClientRect().top }))
          .sort((a, b) => a.top - b.top)
          .map((row) => row.id),
      section,
    );
    const put = structureSave(page);
    await page.mouse.up();
    return { put: await put, preview };
  }
  // Keep the rows in the middle of the window: dnd-kit scrolls the page while the pointer is within
  // 20 % of an edge, which would carry the row into a neighbouring section.
  const centre = async (id) => {
    await page.evaluate((rowId) => {
      const row = document.querySelector(`[data-ppk-edit-item="${rowId}"]`);
      window.scrollTo(0, window.scrollY + row.getBoundingClientRect().top - window.innerHeight / 2);
    }, id);
    await page.waitForTimeout(250);
  };
  await centre(C1);
  // Down into section 2: section 1 loses the row, so the target rows move up under the pointer —
  // the row lands exactly where the drag shows it.
  const down = await drag(C1, "2-1", 0.2, "plan");
  check("перетаскивание своего пункта вниз в раздел 2 сохранено", down.put?.status() === 200, down.put?.status());
  const planAfterDrag = await sectionIds(page, "plan");
  check(
    "перетаскивание: пункт встал в разделе 2 там, где был показан при перетаскивании",
    planAfterDrag.includes(C1) && JSON.stringify(planAfterDrag) === JSON.stringify(down.preview),
    { preview: down.preview.slice(0, 3), saved: planAfterDrag.slice(0, 3) },
  );
  if (planAfterDrag[0] !== C1) {
    await centre(C1);
    const up = await drag(C1, "2-1", 0.25, "plan");
    const planAfterUp = await sectionIds(page, "plan");
    check("перетаскивание вверх внутри раздела сохранено, итог = показанному", up.put?.status() === 200 && JSON.stringify(planAfterUp) === JSON.stringify(up.preview), { status: up.put?.status(), preview: up.preview.slice(0, 3), saved: planAfterUp.slice(0, 3) });
  }
  const planFirst = await sectionIds(page, "plan");
  check("свой пункт первым в разделе 2 (2.1)", planFirst[0] === C1 && (await rowNumber(page, C1)) === "2.1", planFirst.slice(0, 2));

  // AC3: remove from the program and restore; a standard hidden item has no «delete forever».
  await menuAction(page, `[data-ppk-edit-item-menu="${C1}"]`, "Удалить из программы");
  const removeText = await confirmBox(page).innerText();
  check("удаление своего пункта из программы: «данные останутся»", /Данные и файлы пункта останутся/.test(removeText), removeText.slice(0, 200));
  saved = structureSave(page);
  await confirmBox(page).getByRole("button", { name: "Удалить", exact: true }).click();
  await saved;
  await menuAction(page, '[data-ppk-edit-item-menu="2-5"]', "Удалить из программы");
  saved = structureSave(page);
  await confirmBox(page).getByRole("button", { name: "Удалить", exact: true }).click();
  await saved;
  const hiddenRow = await page.locator(`[data-ppk-edit-hidden-item="${C1}"]`).innerText();
  check("«Удалённые пункты»: «Свой пункт · раздел»", /Свой пункт · 2\./.test(hiddenRow), hiddenRow.replace(/\n/g, " | "));
  check("«Удалить навсегда» — только у своего пункта", (await page.locator(`[data-ppk-edit-delete-forever="${C1}"]`).count()) === 1 && (await page.locator('[data-ppk-edit-delete-forever="2-5"]').count()) === 0);
  await page.locator("[data-ppk-edit-hidden]").scrollIntoViewIfNeeded();
  await shot(page, "03-hidden-list-desktop-light", false);
  saved = structureSave(page);
  await page.locator(`[data-ppk-edit-restore="${C1}"]`).click();
  await saved;
  check("«Вернуть»: свой пункт снова 2.1", (await rowNumber(page, C1)) === "2.1", await rowNumber(page, C1));
  saved = structureSave(page);
  await page.locator('[data-ppk-edit-restore="2-5"]').click();
  await saved;
  check("строка состояния: «Сохранено»", /Сохранено/.test(await page.locator("[data-ppk-edit-status]").innerText()));
  await shot(page, "04-editor-custom-desktop-light");

  // «Готово»: the overview follows the structure with custom items.
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator(`[data-ppk-item="${C1}"]`).waitFor({ timeout: 60_000 });
  const ready1 = await readiness(page);
  check("прогресс: 34 пункта (32 + 2 своих), заполненных столько же", ready1.total === 34 && ready1.done === ready0.done, ready1.text);
  const link1 = await page.locator(`[data-ppk-item="${C1}"]`).innerText();
  check("обзор: свой пункт — номер 2.1 и название", /2\.1/.test(link1) && link1.includes(TITLE_1B), link1.replace(/\n/g, " "));
  check("обзор: второй свой пункт — в «Приложениях»", (await page.locator(`[data-ppk-section="appendix"] [data-ppk-item="${C2}"]`).count()) === 1);
  const emptyLabel = await statusLabel(page, C1);
  check("обзор: у своего пункта статус «не заполнен»", Boolean(emptyLabel), emptyLabel);

  // «Следующий пункт»: the custom item, when it is the first unfilled one in the program.
  const layoutNow = (await apiLayout(page)).body.layout;
  const firstC1 = { ...layoutNow, items: [{ ...layoutNow.items.find((item) => item.id === C1), section: "primary" }, ...layoutNow.items.filter((item) => item.id !== C1)] };
  const putFirst = await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout: firstC1 } });
  await openOverview(page);
  const nextBefore = await nextItemId(page);
  check("«Следующий пункт» — незаполненный свой пункт, когда он первый (1.1)", putFirst.status() === 200 && nextBefore === C1, { put: putFirst.status(), nextBefore });
  await shot(page, "05-overview-custom-next-desktop-light", false);

  // AC2: item window from the overview.
  await page.locator(`[data-ppk-item="${C1}"]`).click();
  const dialog = page.locator("[data-ppk-item-dialog]");
  await dialog.locator(`[data-ppk-custom-text="${C1}"]`).waitFor({ timeout: 60_000 });
  const dialogTitle = await dialog.locator("h2").first().innerText();
  check("окно своего пункта: номер и название в шапке", /1\.1/.test(dialogTitle) && dialogTitle.includes(TITLE_1B), dialogTitle);
  check("окно своего пункта: подпись «Свой пункт программы: текст и файлы»", /Свой пункт программы: текст и файлы/.test(await dialog.innerText()));
  const textarea = dialog.locator(`[data-ppk-custom-text="${C1}"] textarea`);
  const textareaBox = await textarea.boundingBox();
  check("большое поле для текста (≥ 250 px)", Boolean(textareaBox) && textareaBox.height >= 250, textareaBox);
  check("поле пустое, «Сохранить» неактивна, статус «Не заполнено»", (await textarea.inputValue()) === "" && (await dialog.locator("[data-ppk-custom-save]").isDisabled()) && /Не заполнено/.test(await dialog.locator(`[data-ppk-custom-text="${C1}"]`).innerText()));
  const folder = dialog.locator(`[data-ppk-folder="item:${C1}"]`);
  await folder.locator("button").first().waitFor({ timeout: 30_000 });
  check("файлы пункта: пустая папка с «Загрузить»", /Загрузить/.test(await folder.innerText()), (await folder.innerText()).replace(/\n/g, " | ").slice(0, 160));
  await shot(page, "06-custom-item-modal-empty-desktop-light", false);

  await textarea.fill(TEXT_1);
  let put = itemSave(page, C1);
  await dialog.locator("[data-ppk-custom-save]").click();
  check("текст своего пункта сохранён (PUT 200)", (await put)?.status() === 200);
  await page.waitForFunction((id) => /Сохранено \d/.test(document.querySelector(`[data-ppk-custom-text="${id}"]`)?.innerText ?? ""), C1, { timeout: 10_000 }).catch(() => undefined);
  const savedStatus = await dialog.locator(`[data-ppk-custom-text="${C1}"]`).innerText();
  check("статус «Сохранено <дата>»", /Сохранено \d/.test(savedStatus), savedStatus.replace(/\n/g, " | ").slice(0, 120));

  // PDF with the text only (baseline for the image count).
  const pdfText = await savePdf(page, "program-custom-text");
  check("PDF (текст): 200", pdfText.status === 200, pdfText.status);
  check("PDF: свой пункт в содержании — «1.1. <название>»", new RegExp(`1\\.1\\.\\s+${TITLE_1B}`).test(pdfText.text), pdfText.text.match(/\d\.\d+\.\s+Программа обучения[^\n]*/)?.[0]);
  check("PDF: текст своего пункта", /Обучение персонала проводится/.test(pdfText.text) && /Ответственный — технолог/.test(pdfText.text));
  check("PDF: свой пункт «Приложений» — в содержании", pdfText.text.includes(TITLE_2));

  // AC2: upload, open, delete, upload again.
  let upload = fileUpload(page);
  await folder.locator('input[type="file"]').setInputFiles({ name: "приказ-об-обучении.png", mimeType: "image/png", buffer: scan1 });
  check("файл загружен (POST 201)", (await upload)?.status() === 201, (await upload)?.status());
  await fileLinks(dialog, C1).first().waitFor({ timeout: 30_000 });
  check("файл в списке", /приказ-об-обучении\.png/.test(await fileLinks(dialog, C1).first().innerText()));
  const href = await fileLinks(dialog, C1).first().getAttribute("href");
  const opened = await page.request.get(`${BASE}${href}`);
  const openedBody = await opened.body();
  check("файл открывается (200, те же байты)", opened.status() === 200 && openedBody.equals(scan1), { status: opened.status(), type: opened.headers()["content-type"], size: openedBody.length });
  await shot(page, "07-custom-item-modal-filled-desktop-light", false);
  await folder.getByRole("button", { name: "Удалить файл" }).click();
  const removal = fileRemove(page);
  await confirmBox(page).getByRole("button", { name: "Удалить файл" }).click();
  check("файл удалён (DELETE 200)", (await removal)?.status() === 200, (await removal)?.status());
  await fileLinks(dialog, C1).first().waitFor({ state: "detached", timeout: 30_000 }).catch(() => undefined);
  check("список файлов пуст", (await fileLinks(dialog, C1).count()) === 0 && fileCount(C1) === "0");
  upload = fileUpload(page);
  await folder.locator('input[type="file"]').setInputFiles({ name: "приказ-об-обучении.png", mimeType: "image/png", buffer: scan1 });
  check("файл загружен снова (POST 201)", (await upload)?.status() === 201);
  await fileLinks(dialog, C1).first().waitFor({ timeout: 30_000 });
  check("в базе: текст — одиночная запись области, файл — папка item:<id>", textCount(C1) === "1" && fileCount(C1) === "1", { text: textCount(C1), files: fileCount(C1) });
  check(
    "в базе: запись текста — `custom-item-text:<id>`",
    sql(`select singleton from "PpkRecord" where "organizationId"=${quote(data.orgId)} and block='custom-item-text'`) === `custom-item-text:${C1}`,
  );

  // Reload: the text and the file stay. The window closes with router.back()
  // after its 160 ms animation: wait for it, or it aborts the next navigation.
  await page.keyboard.press("Escape");
  await page.waitForURL((url) => url.pathname === "/production-control", { timeout: 15_000 });
  await page.waitForTimeout(300);
  await page.goto(`${BASE}/production-control/item/${C1}`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  const reloaded = page.locator(`[data-ppk-custom-text="${C1}"] textarea`);
  await reloaded.waitFor({ timeout: 60_000 });
  check("после перезагрузки: текст на месте", (await reloaded.inputValue()) === TEXT_1);
  await fileLinks(page, C1).first().waitFor({ timeout: 30_000 });
  check("после перезагрузки: файл на месте", (await fileLinks(page, C1).count()) === 1);
  const pageTitle = await page.locator("h1").first().innerText();
  check("страница пункта: номер и название", /1\.1/.test(pageTitle) && pageTitle.includes(TITLE_1B), pageTitle);
  await shot(page, "08-custom-item-page-desktop-light");

  // Status and progress.
  await openOverview(page);
  const ready2 = await readiness(page);
  check("прогресс: заполненных +1 (свой пункт)", ready2.done === ready1.done + 1 && ready2.total === 34, { before: ready1.text, after: ready2.text });
  const doneLabel = await statusLabel(page, C1);
  check("обзор: статус своего пункта сменился на «заполнен»", Boolean(doneLabel) && doneLabel !== emptyLabel, { emptyLabel, doneLabel });
  const nextAfter = await nextItemId(page);
  check("«Следующий пункт» — уже не заполненный свой пункт", nextAfter !== C1, nextAfter);
  await shot(page, "09-overview-custom-filled-desktop-light", false);

  // Second custom item: text and file via the API, then removed from the program in the editor.
  const putText2 = await page.request.put(`${BASE}${STRUCTURE}/items/${C2}`, { data: { text: "Генеральная уборка — раз в неделю." } });
  const upload2 = await page.request.post(`${BASE}${FILES}`, { multipart: { folder: `item:${C2}`, file: { name: "акт-уборки.png", mimeType: "image/png", buffer: scan2 } } });
  check("второй пункт: текст и файл (200 / 201)", putText2.status() === 200 && upload2.status() === 201, { text: putText2.status(), file: upload2.status() });
  await openEditor(page);
  await menuAction(page, `[data-ppk-edit-item-menu="${C2}"]`, "Удалить из программы");
  saved = structureSave(page);
  await confirmBox(page).getByRole("button", { name: "Удалить", exact: true }).click();
  check("второй пункт убран из программы (PUT 200)", (await saved)?.status() === 200);
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });

  // AC6: PDF with the file; the removed custom item is not printed.
  const pdfFiles = await savePdf(page, "program-custom-files");
  check("PDF (файлы): 200", pdfFiles.status === 200, pdfFiles.status);
  check("PDF: файл своего пункта напечатан (картинок больше, чем без файла)", pdfFiles.images > pdfText.images, { withoutFile: pdfText.images, withFile: pdfFiles.images, pages: [pdfText.pages, pdfFiles.pages] });
  check("PDF: убранный из программы свой пункт не печатается", !pdfFiles.text.includes(TITLE_2) && !/Генеральная уборка — раз в неделю/.test(pdfFiles.text));
  check("PDF: свой пункт и его текст — на месте", new RegExp(`1\\.1\\.\\s+${TITLE_1B}`).test(pdfFiles.text) && /Обучение персонала проводится/.test(pdfFiles.text));

  // ─── Desktop, dark ───
  const deskDark = await newContext(browser, { theme: "dark", height: 2400 });
  const dark = await deskDark.newPage();
  watchErrors(dark, errors);
  await login(dark, data.manager);
  await openOverview(dark);
  check("тёмная тема: включена", (await dark.evaluate(() => document.querySelector(".app-shell")?.getAttribute("data-app-theme"))) === "dark");
  await openEditor(dark);
  await shot(dark, "10-editor-custom-desktop-dark");
  const darkDelete = await contrastOf(dark.locator(`[data-ppk-edit-delete-forever="${C2}"]`));
  check("тёмная тема: «Удалить навсегда» читается (текст светлее фона)", darkDelete.text > darkDelete.bg, darkDelete);
  await dark.locator("[data-ppk-edit-done]").click();
  await dark.locator(`[data-ppk-item="${C1}"]`).waitFor({ timeout: 60_000 });
  await dark.locator(`[data-ppk-item="${C1}"]`).click();
  await dark.locator(`[data-ppk-item-dialog] [data-ppk-custom-text="${C1}"]`).waitFor({ timeout: 60_000 });
  await fileLinks(dark, C1).first().waitFor({ timeout: 30_000 });
  const darkText = await contrastOf(dark.locator(`[data-ppk-custom-text="${C1}"] textarea`));
  check("тёмная тема: поле текста — светлый текст на тёмном фоне", darkText.text > darkText.bg && darkText.bg < 0.2, darkText);
  await shot(dark, "11-custom-item-modal-desktop-dark", false);
  await deskDark.close();

  // ─── Phone 390 px, light and dark ───
  for (const theme of ["light", "dark"]) {
    const phoneContext = await newContext(browser, { mobile: true, theme });
    const phone = await phoneContext.newPage();
    watchErrors(phone, errors);
    await login(phone, data.manager);
    await openOverview(phone);
    check(`телефон (${theme}): ширина 390`, phone.viewportSize().width === 390, phone.viewportSize());
    check(`телефон (${theme}): обзор без горизонтальной прокрутки`, (await overflow(phone)) <= 1, await overflow(phone));
    await phone.locator(`[data-ppk-item="${C1}"]`).scrollIntoViewIfNeeded();
    await shot(phone, `12-overview-phone-${theme}`, false);
    await openEditor(phone);
    check(`телефон (${theme}): правка без горизонтальной прокрутки`, (await overflow(phone)) <= 1, await overflow(phone));
    await phone.locator('[data-ppk-edit-add="plan"]').scrollIntoViewIfNeeded();
    await shot(phone, `13-editor-add-phone-${theme}`, false);
    await phone.locator("[data-ppk-edit-hidden]").scrollIntoViewIfNeeded();
    const deleteBox = await phone.locator(`[data-ppk-edit-delete-forever="${C2}"]`).boundingBox();
    check(`телефон (${theme}): «Удалить навсегда» — значок (≤ 40 px)`, Boolean(deleteBox) && deleteBox.width <= 40, deleteBox);
    await shot(phone, `14-hidden-list-phone-${theme}`, false);
    await phone.locator('[data-ppk-edit-add="prp"]').click();
    await promptBox(phone).waitFor({ timeout: 10_000 });
    await phone.locator("#prompt-async-input").fill("Свой пункт с телефона");
    await shot(phone, `15-add-dialog-phone-${theme}`, false);
    await phone.keyboard.press("Escape");
    await promptBox(phone).waitFor({ state: "detached", timeout: 10_000 });
    await phone.goto(`${BASE}/production-control/item/${C1}`, { waitUntil: "load", timeout: 180_000 });
    await streamed(phone);
    await fileLinks(phone, C1).first().waitFor({ timeout: 30_000 });
    check(`телефон (${theme}): страница своего пункта без горизонтальной прокрутки`, (await overflow(phone)) <= 1, await overflow(phone));
    await shot(phone, `16-custom-item-phone-${theme}`);
    await phoneContext.close();
  }
  const afterPhones = await apiLayout(page);
  check("телефон: отменённое добавление ничего не сохранило", (afterPhones.body?.layout?.items ?? []).filter((item) => item.custom).length === 2);

  // AC4: delete forever (from «Удалённые пункты», with confirmation).
  await openOverview(page);
  await openEditor(page);
  await page.locator(`[data-ppk-edit-delete-forever="${C2}"]`).click();
  const foreverText = await confirmBox(page).innerText();
  check("«Удалить навсегда»: подтверждение — текст и файлы удалятся", /его текст и файлы удалятся/.test(foreverText) && /Отменить это нельзя/.test(foreverText), foreverText.slice(0, 220));
  await shot(page, "17-delete-forever-confirm-desktop-light", false);
  put = itemSave(page, C2);
  await confirmBox(page).getByRole("button", { name: "Удалить навсегда", exact: true }).click();
  check("«Удалить навсегда» (DELETE 200)", (await put)?.status() === 200);
  check("уведомление «Пункт удалён навсегда»", await page.getByText("Пункт удалён навсегда").first().waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await page.locator(`[data-ppk-edit-hidden-item="${C2}"]`).waitFor({ state: "detached", timeout: 15_000 }).catch(() => undefined);
  check("пункта нет в «Удалённых пунктах»", (await page.locator(`[data-ppk-edit-hidden-item="${C2}"]`).count()) === 0);
  const afterForever = await apiLayout(page);
  check("API: пункта нет в структуре", !(afterForever.body?.layout?.items ?? []).some((item) => item.id === C2));
  check("в базе: текст и файлы пункта удалены", textCount(C2) === "0" && fileCount(C2) === "0", { text: textCount(C2), files: fileCount(C2) });
  const putGone = await page.request.put(`${BASE}${STRUCTURE}/items/${C2}`, { data: { text: "x" } });
  const filesGone = await page.request.get(`${BASE}${FILES}?folder=${encodeURIComponent(`item:${C2}`)}`);
  check("API: текст удалённого навсегда — 404, его папка — 400", putGone.status() === 404 && filesGone.status() === 400, { put: putGone.status(), files: filesGone.status() });
  check(
    "журнал аудита: удаление навсегда записано",
    sql(`select count(*) from "AuditLog" where "organizationId"=${quote(data.orgId)} and action='production-control.custom-item-delete' and "entityId"=${quote(C2)}`) === "1",
  );

  // AC5: reset — standard items as in the document, own items go to «Удалённые пункты» with their data.
  await page.locator("[data-ppk-edit-reset]").click();
  const resetText = await confirmBox(page).innerText();
  check("сброс: в подтверждении сказано про свои пункты", /Свои пункты не удалятся/.test(resetText), resetText.slice(0, 260));
  saved = structureSave(page);
  await confirmBox(page).getByRole("button", { name: "Вернуть", exact: true }).click();
  check("сброс сохранён (DELETE 200)", (await saved)?.status() === 200);
  await page.locator(`[data-ppk-edit-hidden-item="${C1}"]`).waitFor({ timeout: 15_000 }).catch(() => undefined);
  check("после сброса: свой пункт — в «Удалённых пунктах»", (await page.locator(`[data-ppk-edit-hidden-item="${C1}"]`).count()) === 1);
  check("после сброса: кнопка сброса неактивна", await page.locator("[data-ppk-edit-reset]").isDisabled());
  const afterReset = (await apiLayout(page)).body?.layout?.items ?? [];
  const standardAfter = afterReset.filter((item) => !item.custom);
  check(
    "после сброса: стандартные пункты — как в документе, свой — скрыт",
    JSON.stringify(standardAfter.map((item) => item.id)) === JSON.stringify(standardOrder) && standardAfter.every((item) => !item.hidden && !item.title) && afterReset.find((item) => item.id === C1)?.hidden === true,
  );
  check("после сброса: текст и файл своего пункта целы", textCount(C1) === "1" && fileCount(C1) === "1");
  await page.locator("[data-ppk-edit-hidden]").scrollIntoViewIfNeeded();
  await shot(page, "18-after-reset-desktop-light", false);
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => /из 32/.test(document.querySelector("[data-ppk-readiness] p")?.textContent ?? ""), null, { timeout: 30_000 }).catch(() => undefined);
  const ready3 = await readiness(page);
  check("после сброса: прогресс по 32 пунктам", ready3.total === 32, ready3.text);

  // The hidden custom item keeps its page: notice, text, file; «Вернуть в программу».
  await page.goto(`${BASE}/production-control/item/${C1}`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  const notice = page.locator(`[data-ppk-item-hidden="${C1}"]`);
  await page.locator(`[data-ppk-custom-text="${C1}"] textarea`).waitFor({ timeout: 60_000 });
  check("страница скрытого своего пункта: пометка и текст на месте", (await notice.count()) === 1 && (await page.locator(`[data-ppk-custom-text="${C1}"] textarea`).inputValue()) === TEXT_1);
  await shot(page, "19-custom-item-hidden-page-desktop-light", false);
  const back = structureSave(page);
  await notice.getByRole("button", { name: "Вернуть в программу" }).click();
  check("«Вернуть в программу» (PUT 200)", (await back)?.status() === 200);
  await page.waitForFunction((id) => !document.querySelector(`[data-ppk-item-hidden="${id}"]`), C1, { timeout: 30_000 }).catch(() => undefined);
  const backTitle = await page.locator("h1").first().innerText();
  check("после возврата: номер в шапке (1.10 — конец своего раздела)", /1\.10/.test(backTitle), backTitle);

  // API guards.
  const many = Array.from({ length: 51 }, (_, index) => ({ id: `c-${String(index).padStart(12, "0")}`, section: "plan", title: `Пункт ${index + 1}`, hidden: false, custom: true }));
  const tooMany = await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout: { sections: [], items: many } } });
  check("API: 51 свой пункт — 400", tooMany.status() === 400, (await tooMany.text()).slice(0, 160));
  const noTitle = await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout: { sections: [], items: [{ id: "c-000000000001", section: "plan", title: null, hidden: false, custom: true }] } } });
  check("API: свой пункт без названия — 400", noTitle.status() === 400, (await noTitle.text()).slice(0, 160));
  const longTitle = await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout: { sections: [], items: [{ id: "c-000000000001", section: "plan", title: "x".repeat(301), hidden: false, custom: true }] } } });
  check("API: название своего пункта длиннее 300 — 400", longTitle.status() === 400, (await longTitle.text()).slice(0, 160));
  const standardText = await page.request.put(`${BASE}${STRUCTURE}/items/1-1`, { data: { text: "x" } });
  const unknownDelete = await page.request.delete(`${BASE}${STRUCTURE}/items/c-zzzzzzzzzzzz`);
  check("API пункта: стандартный и неизвестный — 404", standardText.status() === 404 && unknownDelete.status() === 404, { standard: standardText.status(), unknown: unknownDelete.status() });
  const longText = await page.request.put(`${BASE}${STRUCTURE}/items/${C1}`, { data: { text: "x".repeat(30001) } });
  check("API: текст длиннее 30 000 знаков — 400", longText.status() === 400, (await longText.text()).slice(0, 160));
  const unknownFolder = await page.request.get(`${BASE}${FILES}?folder=${encodeURIComponent("item:c-zzzzzzzzzzzz")}`);
  check("API файлов: папка неизвестного пункта — 400", unknownFolder.status() === 400, unknownFolder.status());
  // notFound() → «Такой страницы нет». The dashboard streams, so the HTTP status is already 200 — the
  // same as for any unknown item id in this route (e.g. `zzz`).
  const unknownPage = await page.goto(`${BASE}/production-control/item/c-zzzzzzzzzzzz`, { waitUntil: "load", timeout: 180_000 });
  await streamed(page);
  const unknownTitle = await page.locator("h1").first().innerText().catch(() => "");
  const unknownStandard = await page.request.get(`${BASE}/production-control/item/zzz`);
  check(
    "страница неизвестного своего пункта — «Такой страницы нет», без панели (как у неизвестного стандартного id)",
    /Такой страницы нет/.test(unknownTitle) && (await page.locator("[data-ppk-custom-text]").count()) === 0 && unknownPage?.status() === unknownStandard.status(),
    { title: unknownTitle, status: unknownPage?.status(), standardUnknownStatus: unknownStandard.status() },
  );
  check("в базе: после отказов своих пунктов по-прежнему один", (((await apiLayout(page)).body?.layout?.items ?? []).filter((item) => item.custom).map((item) => item.id)).join() === C1);

  // AC7: cook has no access.
  const cookContext = await newContext(browser);
  const cook = await cookContext.newPage();
  await login(cook, data.cook);
  const cookPut = await cook.request.put(`${BASE}${STRUCTURE}/items/${C1}`, { data: { text: "x" } });
  const cookDelete = await cook.request.delete(`${BASE}${STRUCTURE}/items/${C1}`);
  const cookFiles = await cook.request.get(`${BASE}${FILES}?folder=${encodeURIComponent(`item:${C1}`)}`);
  check("повар: текст, удаление и папка своего пункта — 403", [cookPut, cookDelete, cookFiles].every((response) => response.status() === 403), [cookPut.status(), cookDelete.status(), cookFiles.status()]);
  await cookContext.close();

  // Clean up: deleting the last custom item of a standard structure removes the record.
  const cleanup = await page.request.delete(`${BASE}${STRUCTURE}/items/${C1}`);
  check("уборка: свой пункт удалён навсегда, структура снова стандартная (записи нет)", cleanup.status() === 200 && layoutCount() === "0" && textCount(C1) === "0" && fileCount(C1) === "0", cleanup.status());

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
