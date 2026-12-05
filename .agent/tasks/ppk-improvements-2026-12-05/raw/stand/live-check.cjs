/*
 * Live check of the 20 PPK improvements (spec ppk-improvements-2026-12-05, AC1–AC20, AC22) against the
 * local stand (next start on :3005, local haccp_smoke DB). Never runs against production.
 *
 *   source stand-env.sh && node live-check.cjs <data.json> <out-dir> <fill-all.ts>
 *
 * Phase A runs on a fresh PPK (nothing filled). Phase B fills every item with <fill-all.ts> (a stand-only
 * seeding script, kept outside the repository), checks the «all filled» state and resets the PPK again.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices, request: pwRequest } = require("playwright");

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
/** The forced save failure (AC20) logs one «status of 500» on purpose. */
let expected500 = 0;
function watchErrors(page, bag) {
  page.on("pageerror", (error) => bag.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || NOISE.test(message.text())) return;
    if (expected500 > 0 && /status of 500/.test(message.text())) {
      expected500 -= 1;
      return;
    }
    bag.push(`console: ${message.text().slice(0, 300)}`);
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

async function newContext(browser, { mobile = false, theme = "light", height = 1000, storageState } = {}) {
  const options = mobile
    ? { ...devices["iPhone 13"], locale: "ru-RU" }
    : { viewport: { width: 1440, height }, deviceScaleFactor: 2, locale: "ru-RU" };
  const context = await browser.newContext({ ...options, ...(storageState ? { storageState } : {}) });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await context.addCookies([{ name: "wesetup-theme", value: theme, url: BASE }]);
  await context.addInitScript(themeInit(theme));
  return context;
}

const OVERVIEW = "/production-control";
const STRUCTURE = "/api/production-control/structure";
const STATUSES = "/api/production-control/structure/statuses";
const RECORDS = "/api/production-control/records";
/** Next matching response; null on timeout (the check then fails instead of crashing). */
const nextResponse = (page, test, timeout = 30_000) => page.waitForResponse(test, { timeout }).catch(() => null);
const structureSave = (page) =>
  nextResponse(page, (r) => r.url().endsWith(STRUCTURE) && ["PUT", "DELETE"].includes(r.request().method()));
const recordSave = (page, timeout) =>
  nextResponse(page, (r) => r.url().includes(RECORDS) && ["POST", "PATCH"].includes(r.request().method()), timeout);
const itemSave = (page, id, timeout) =>
  nextResponse(page, (r) => r.url().endsWith(`${STRUCTURE}/items/${id}`) && r.request().method() === "PUT", timeout);

// A closed window leaves an inert, aria-hidden copy for its exit animation (`motion-presence.ts`,
// `data-motion-ghost`, 160 ms). It is not a window: skip it, or a confirm opened right after the
// previous one matches twice (run 3).
const LIVE = ":not([data-motion-ghost]):not([data-motion-ghost] *)";
const confirmBox = (page) => page.locator(`[aria-labelledby="confirm-dialog-title"]${LIVE}`);
/** Placeholder wider than the field's text box, and how the field cuts it (`text-overflow`). */
const placeholderFit = (input) =>
  input.evaluate((node) => {
    const style = getComputedStyle(node);
    const context = document.createElement("canvas").getContext("2d");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const box = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const text = Math.round(context.measureText(node.placeholder).width);
    return { longer: text > box, text, box: Math.round(box), textOverflow: style.textOverflow };
  });
const promptBox = (page) => page.locator(`[data-testid="prompt-async-host"] [aria-labelledby="prompt-async-title"]${LIVE}`);
const dialogOf = (page) => page.locator("[data-ppk-item-dialog]");
const searchInput = (page) => page.locator('[data-ppk-search] input[type="search"]');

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

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}
async function streamed(page) {
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'), null, { timeout: 60_000 });
}
async function shot(page, name, fullPage = true) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}
/** Тексты новых уведомлений: показанные до `dismissToasts` не считаются. */
async function toastText(page) {
  const fresh = page.locator("[data-sonner-toast]:not([data-ppk-seen])");
  await fresh.first().waitFor({ timeout: 10_000 }).catch(() => undefined);
  return (await fresh.allInnerTexts()).join(" | ");
}
/**
 * Уже показанные уведомления — отметкой, а не удалением: узлы принадлежат React
 * (sonner), и удаление из DOM ломает следующие уведомления (прогон 2).
 */
async function dismissToasts(page) {
  await page.evaluate(() => document.querySelectorAll("[data-sonner-toast]").forEach((node) => node.setAttribute("data-ppk-seen", "")));
}

async function apiLayout(page) {
  const response = await page.request.get(`${BASE}${STRUCTURE}`);
  return response.json().then((body) => body.layout);
}
async function putLayout(page, layout) {
  return (await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout } })).status();
}
async function apiStatuses(page) {
  const response = await page.request.get(`${BASE}${STATUSES}`);
  return { status: response.status(), headers: response.headers(), body: await response.json().catch(() => null) };
}
const normLayout = (layout) =>
  JSON.stringify({
    sections: (layout?.sections ?? []).map((section) => `${section.key}:${section.title ?? ""}`),
    items: (layout?.items ?? []).map((item) => `${item.id}:${item.section}:${item.title ?? ""}:${item.hidden ? 1 : 0}`),
  });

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
async function openEditor(page) {
  await page.locator("[data-ppk-structure-edit]").click();
  await page.locator("[data-ppk-structure-editor]").waitFor({ timeout: 30_000 });
}
async function finishEditor(page) {
  await page.locator("[data-ppk-edit-done]").click();
  await page.locator("[data-ppk-structure-v2]").waitFor({ timeout: 60_000 });
  await page.locator("[data-ppk-structure-editor]").waitFor({ state: "detached", timeout: 60_000 });
}
async function readiness(page) {
  const text = await page.locator("[data-ppk-readiness] p").first().innerText();
  const match = text.match(/(\d+)\D+(\d+)/);
  return { text, done: Number(match?.[1]), total: Number(match?.[2]) };
}
async function search(page, text) {
  await searchInput(page).fill(text);
  await page.waitForTimeout(450);
}
async function visibleIds(page) {
  return page.locator("[data-ppk-item]").evaluateAll((nodes) =>
    nodes.filter((node) => node.offsetParent !== null).map((node) => node.getAttribute("data-ppk-item")),
  );
}
async function allIds(page) {
  return page.locator("[data-ppk-item]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-ppk-item")));
}
async function filterCounts(page) {
  return page.locator("[data-ppk-filter]").evaluateAll((nodes) =>
    Object.fromEntries(nodes.map((node) => [node.getAttribute("data-ppk-filter"), Number(node.querySelector("span")?.textContent ?? NaN)])),
  );
}
async function checkedFilter(page) {
  return page.locator('[data-ppk-filter][aria-checked="true"]').getAttribute("data-ppk-filter");
}
async function sectionsOfItems(page) {
  return page.locator("[data-ppk-section]").evaluateAll((nodes) =>
    nodes.map((node) => ({
      key: node.getAttribute("data-ppk-section"),
      title: node.querySelector("h3 button span.min-w-0")?.textContent ?? "",
      progress: node.querySelector("[data-ppk-section-progress]")?.textContent ?? "",
      done: Boolean(node.querySelector("[data-ppk-section-progress] [data-ppk-section-done]")),
      bar: node.querySelector('[role="progressbar"]')
        ? {
            now: node.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"),
            max: node.querySelector('[role="progressbar"]').getAttribute("aria-valuemax"),
          }
        : null,
      ids: [...node.querySelectorAll("[data-ppk-item]")].map((link) => link.getAttribute("data-ppk-item")),
    })),
  );
}
const historyLength = (page) => page.evaluate(() => history.length);
const activeItem = (page) => page.evaluate(() => document.activeElement?.getAttribute("data-ppk-item") ?? null);
const pathOf = (page) => new URL(page.url()).pathname;

/** Opens the item window from the overview link and waits for its content and status. */
async function openItemWindow(page, id, contentSelector) {
  await page.locator(`[data-ppk-item="${id}"]`).click();
  await page.waitForURL((url) => url.pathname === `/production-control/item/${id}`, { timeout: 60_000 });
  await dialogOf(page).waitFor({ timeout: 60_000 });
  if (contentSelector) await dialogOf(page).locator(contentSelector).waitFor({ timeout: 60_000 });
}
async function waitItemInWindow(page, id, contentSelector) {
  await page.waitForURL((url) => url.pathname === `/production-control/item/${id}`, { timeout: 60_000 });
  await page.waitForFunction(
    (itemId) => document.querySelector(`[data-ppk-item-dialog] [data-ppk-item-pager] a[href$="/item/${itemId}"]`) === null,
    id,
    { timeout: 60_000 },
  ).catch(() => undefined);
  if (contentSelector) await dialogOf(page).locator(contentSelector).waitFor({ timeout: 60_000 });
}
async function statusChip(scope) {
  const chip = scope.locator("[data-ppk-item-status]");
  await chip.first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  if ((await chip.count()) === 0) return null;
  return { status: await chip.first().getAttribute("data-ppk-item-status"), text: (await chip.first().innerText()).trim() };
}
async function closeWindowByEscape(page) {
  await page.keyboard.press("Escape");
  await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
  await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
}

function sql(query) {
  return execFileSync("psql", [DB_URL, "-tAc", query], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
}
const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

function fillAll(mode) {
  const out = execFileSync("npx", ["tsx", FILL_ALL, mode, DATA_FILE], {
    cwd: "/home/user/HASSR-Online",
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 600_000,
  }).toString();
  return out.trim().split("\n").slice(-12).join("\n");
}

/**
 * WCAG contrast of the text colour against the background actually painted under it: semi-transparent
 * backgrounds up the tree are composited over the first opaque one.
 */
async function contrastOf(locator) {
  return locator.evaluate((element) => {
    const parse = (css) => {
      const m = css.match(/[\d.]+/g) || [];
      return { r: Number(m[0] ?? 0), g: Number(m[1] ?? 0), b: Number(m[2] ?? 0), a: m[3] === undefined ? 1 : Number(m[3]) };
    };
    const lum = ({ r, g, b }) => {
      const [R, G, B] = [r, g, b].map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * R + 0.7152 * G + 0.0722 * B;
    };
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color.a > 0) {
        layers.push(color);
        if (color.a >= 1) break;
      }
    }
    if (!layers.length || layers[layers.length - 1].a < 1) layers.push({ r: 255, g: 255, b: 255, a: 1 });
    let base = layers.pop();
    while (layers.length) {
      const top = layers.pop();
      base = { r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a), b: top.b * top.a + base.b * (1 - top.a), a: 1 };
    }
    const fg = parse(getComputedStyle(element).color);
    const text = { r: fg.r * fg.a + base.r * (1 - fg.a), g: fg.g * fg.a + base.g * (1 - fg.a), b: fg.b * fg.a + base.b * (1 - fg.a) };
    const ratio = (Math.max(lum(text), lum(base)) + 0.05) / (Math.min(lum(text), lum(base)) + 0.05);
    const css = (c) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;
    return { color: css(text), background: css(base), ratio: Number(ratio.toFixed(2)) };
  });
}

const plural = (n) => {
  const form = new Intl.PluralRules("ru-RU").select(n);
  return form === "one" ? `Остался ${n} пункт` : form === "many" ? `Осталось ${n} пунктов` : `Осталось ${n} пункта`;
};

const TEXT_ITEM = "1-9"; // «Основные понятия и определения»: text without a template, empty on a fresh PPK
const TEXT_BLOCK = "text-terms";
const CUSTOM_TITLE = "Учёт температуры холодильников";

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium" });
  const errors = [];
  const desk = await newContext(browser);
  const page = await desk.newPage();
  watchErrors(page, errors);
  let standardOrder = [];
  let customId = null;

  await step("вход и чистое состояние ППК", async () => {
    await login(page, data.manager);
    check("вход руководителя", !page.url().includes("/login"), page.url());
    const layout = await apiLayout(page);
    for (const item of layout?.items ?? []) {
      if (item.custom) await page.request.delete(`${BASE}${STRUCTURE}/items/${item.id}`);
    }
    await page.request.delete(`${BASE}${STRUCTURE}`);
    sql(`delete from "PpkRecord" where "organizationId"=${quote(data.orgId)}`);
    const start = await apiLayout(page);
    standardOrder = (start?.items ?? []).map((item) => item.id);
    check("исходно: стандартная структура (32 пункта), записей ППК нет", standardOrder.length === 32 && sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)}`) === "0", standardOrder.length);
  });

  // ───────────── Обзор ─────────────
  let statuses = {};
  let ready0 = { done: 0, total: 0 };
  await step("AC19, AC6, AC5: «Следующий пункт», метка «Следующий», прогресс разделов", async () => {
    await openOverview(page);
    ready0 = await readiness(page);
    const api = await apiStatuses(page);
    statuses = api.body?.statuses ?? {};
    const nextId = await page.locator("[data-ppk-next-item]").getAttribute("data-ppk-next-item");
    const expectedNext = standardOrder.find((id) => statuses[id] !== "done");
    check("AC19: «Следующий пункт» — первый незаполненный по порядку программы", nextId === expectedNext, { nextId, expectedNext });
    const sections = await sectionsOfItems(page);
    const nextSection = sections.find((section) => section.ids.includes(nextId));
    const sectionText = (await page.locator("[data-ppk-next-section]").innerText()).trim();
    check("AC19: раздел пункта над названием («1. …»)", Boolean(nextSection) && sectionText === nextSection.title && /^\d\. /.test(sectionText), { sectionText, card: nextSection?.title });
    const remaining = (await page.locator("[data-ppk-next-remaining]").innerText()).trim();
    check("AC19: «Осталось N пунктов» = всего − заполнено, склонение по числу", remaining === plural(ready0.total - ready0.done), { remaining, expected: plural(ready0.total - ready0.done), ready: ready0.text });
    check("AC19: склонения ru (1 пункт, 3 пункта, 12 пунктов, 21 пункт)", plural(1) === "Остался 1 пункт" && plural(3) === "Осталось 3 пункта" && plural(12) === "Осталось 12 пунктов" && plural(21) === "Остался 21 пункт");
    const badges = await page.locator("[data-ppk-next-badge]").evaluateAll((nodes) => nodes.map((node) => node.closest("[data-ppk-item]")?.getAttribute("data-ppk-item")));
    check("AC6: метка «Следующий» ровно у одного пункта — того же, что в карточке", badges.length === 1 && badges[0] === nextId, badges);
    check("AC6: текст метки «Следующий»", (await page.locator("[data-ppk-next-badge]").first().innerText()).trim() === "Следующий");
    const bad = sections.filter((section) => {
      const done = section.ids.filter((id) => statuses[id] === "done").length;
      return section.progress.replace(/\s+/g, " ").trim() !== `${done} из ${section.ids.length}` || !section.bar || Number(section.bar.now) !== done || Number(section.bar.max) !== section.ids.length || section.done !== (done === section.ids.length);
    });
    check("AC5: в каждой карточке раздела «N из M» и полоса (aria-valuenow/max), галочка только у заполненного", bad.length === 0 && sections.length === 4, bad.length ? bad : sections.map((section) => `${section.key}: ${section.progress}`));
    check("AC5: в строке разделов галочек нет, пока нет заполненного раздела", (await page.locator("[data-ppk-sections-nav] [data-ppk-section-done]").count()) === sections.filter((section) => section.done).length);
    await shot(page, "01-overview-desktop-light");
  });

  await step("AC1: поиск по номеру и словам, вместе с фильтром, «Ничего не найдено»", async () => {
    await search(page, "2.3");
    check("AC1: «2.3» — только пункт 2.3", JSON.stringify(await visibleIds(page)) === JSON.stringify(["2-3"]), await visibleIds(page));
    check("AC1: число найденных для диктора (role=status): «Найдено 1 из 32»", (await page.locator('[data-ppk-search] [role="status"]').innerText()).trim() === "Найдено 1 из 32", await page.locator('[data-ppk-search] [role="status"]').innerText());
    await search(page, "  ГРУППЕ   хассп ");
    check("AC1: несколько слов, регистр и лишние пробелы не важны — 2.2 и 2.4 (не 2.3 «группы»)", JSON.stringify(await visibleIds(page)) === JSON.stringify(["2-2", "2-4"]), await visibleIds(page));
    await search(page, "хассп");
    const matched = await visibleIds(page);
    const counts = await filterCounts(page);
    const expected = {
      all: matched.length,
      empty: matched.filter((id) => (statuses[id] ?? "empty") === "empty").length,
      started: matched.filter((id) => statuses[id] === "started").length,
      done: matched.filter((id) => statuses[id] === "done").length,
    };
    check("AC1: счётчики фильтра считают найденное", JSON.stringify(counts) === JSON.stringify(expected), { counts, expected, matched });
    await page.locator('[data-ppk-filter="empty"]').click();
    await page.waitForTimeout(300);
    const both = await visibleIds(page);
    check("AC1: поиск и фильтр «Не заполнены» вместе", both.length === expected.empty && both.every((id) => matched.includes(id) && (statuses[id] ?? "empty") === "empty"), both);
    await shot(page, "02-search-filter-desktop-light", false);
    await search(page, "zzzz");
    const noMatches = (await page.locator("[data-ppk-no-matches]").innerText()).trim();
    check("AC1: ничего не найдено — «Ничего не найдено» и «Сбросить»", /Ничего не найдено/.test(noMatches) && /Сбросить/.test(noMatches), noMatches.replace(/\n/g, " | "));
    await shot(page, "03-nothing-found-desktop-light", false);
    await page.locator("[data-ppk-reset]").click();
    await page.waitForTimeout(400);
    check("AC1: «Сбросить» очищает поиск и фильтр — снова все 32", (await visibleIds(page)).length === 32 && (await searchInput(page).inputValue()) === "" && (await checkedFilter(page)) === "all");
  });

  await step("AC2: клавиша «/»", async () => {
    await page.locator("#ppk-structure-title").click();
    await page.keyboard.press("/");
    check("AC2: «/» вне поля — курсор в поиске", await searchInput(page).evaluate((node) => node === document.activeElement));
    check("AC2: в поле «/» не печатается", (await searchInput(page).inputValue()) === "");
    await page.locator("#ppk-structure-title").click();
    await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Slash", bubbles: true, cancelable: true })));
    check("AC2: та же клавиша в русской раскладке («.», code Slash) — тоже в поиск", await searchInput(page).evaluate((node) => node === document.activeElement));
    await page.keyboard.type("1/2");
    check("AC2: в поле ввода «/» печатается как обычно", (await searchInput(page).inputValue()) === "1/2", await searchInput(page).inputValue());
    await search(page, "");
    const hint = page.locator("[data-ppk-search] [data-search-shortcut]");
    check("AC2: подсказка «/» в пустом поле на компьютере", (await hint.count()) === 1 && (await hint.isVisible()) && (await hint.innerText()).trim() === "/");
  });

  await step("AC3: фильтр и поиск в адресе", async () => {
    const before = await historyLength(page);
    await page.locator('[data-ppk-filter="empty"]').click();
    await search(page, "план");
    await page.waitForTimeout(400);
    const url = new URL(page.url());
    check("AC3: адрес — show=empty&q=план", url.pathname === OVERVIEW && url.searchParams.get("show") === "empty" && url.searchParams.get("q") === "план", url.search);
    check("AC3: без новых записей истории", (await historyLength(page)) === before, { before, after: await historyLength(page) });
    await openOverview(page, url.search);
    check("AC3: открытие адреса восстанавливает фильтр и поиск", (await checkedFilter(page)) === "empty" && (await searchInput(page).inputValue()) === "план");
    await page.locator('[data-ppk-filter="all"]').click();
    await search(page, "");
    await page.waitForTimeout(400);
    check("AC3: значения по умолчанию в адрес не пишутся", new URL(page.url()).search === "", page.url());
    const garbage = `?show=hack&q=${encodeURIComponent(`${"я".repeat(150)}\u0001`)}&foo=1`;
    await openOverview(page, garbage);
    const value = await searchInput(page).inputValue();
    check("AC3: мусор игнорируется: неизвестный фильтр — «Все», поиск не длиннее 100 и без управляющих символов", (await checkedFilter(page)) === "all" && value.length <= 100 && !/[\u0000-\u001f]/.test(value), { filter: await checkedFilter(page), length: value.length });
    await page.locator('[data-ppk-filter="done"]').click();
    await page.waitForTimeout(500);
    check("AC3: чужие параметры адреса остаются", new URL(page.url()).searchParams.get("foo") === "1", page.url());
    await openOverview(page);
  });

  await step("AC4: сворачивание разделов", async () => {
    await page.locator('[data-ppk-section-toggle="plan"]').click();
    check("AC4: раздел свернулся (aria-expanded=false, список скрыт)", (await page.locator('[data-ppk-section-toggle="plan"]').getAttribute("aria-expanded")) === "false" && !(await page.locator("#ppk-section-items-plan").isVisible()));
    await openOverview(page);
    await page.locator('[data-ppk-section="plan"][data-ppk-collapsed]').waitFor({ timeout: 5_000 }).catch(() => undefined);
    check("AC4: выбор переживает перезагрузку (localStorage)", (await page.locator('[data-ppk-section="plan"][data-ppk-collapsed]').count()) === 1);
    await search(page, "группе хассп");
    check("AC4: поиск показывает найденное в свёрнутом разделе", (await page.locator('[data-ppk-item="2-2"]').isVisible()) && (await page.locator('[data-ppk-section-toggle="plan"]').getAttribute("aria-expanded")) === "true");
    check("AC4: «Свернуть все» недоступна во время поиска", await page.locator("[data-ppk-collapse-all]").isDisabled());
    await search(page, "");
    check("AC4: без поиска раздел снова свёрнут", !(await page.locator('[data-ppk-item="2-2"]').isVisible()));
    await page.locator('[data-ppk-section-link="plan"]').click();
    await page.waitForTimeout(500);
    check("AC4: переход по строке разделов раскрывает раздел", (await page.locator('[data-ppk-item="2-2"]').isVisible()) && (await page.locator('[data-ppk-section="plan"][data-ppk-collapsed]').count()) === 0);
    check("AC4: переход по строке разделов не пишет #раздел в адрес", new URL(page.url()).hash === "", page.url());
    await page.locator('[data-ppk-collapse-all="collapse"]').click();
    await page.waitForTimeout(300);
    check("AC4: «Свернуть все» — свёрнуты все 4 раздела, кнопка стала «Развернуть все»", (await page.locator("[data-ppk-section][data-ppk-collapsed]").count()) === 4 && /Развернуть все/.test(await page.locator("[data-ppk-collapse-all]").innerText()));
    await shot(page, "04-collapsed-desktop-light", false);
    await page.locator('[data-ppk-collapse-all="expand"]').click();
    await page.waitForTimeout(300);
    check("AC4: «Развернуть все» — свёрнутых нет", (await page.locator("[data-ppk-section][data-ppk-collapsed]").count()) === 0);
  });

  await step("AC10: «Скачать список» (CSV)", async () => {
    const download = async (name) => {
      const [file] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.locator("[data-ppk-download-list]").click()]);
      const target = path.join(OUT, name);
      await file.saveAs(target);
      return { name: file.suggestedFilename(), bytes: readFileSync(target) };
    };
    const all = await download("ppk-items-all.csv");
    const text = all.bytes.toString("utf8");
    const lines = text.replace(/^﻿/, "").split("\r\n");
    check("AC10: имя файла ppk-items-<дата>.csv", /^ppk-items-\d{4}-\d{2}-\d{2}\.csv$/.test(all.name), all.name);
    check("AC10: UTF-8 с BOM", all.bytes[0] === 0xef && all.bytes[1] === 0xbb && all.bytes[2] === 0xbf);
    check("AC10: заголовок «Номер;Раздел;Пункт;Статус;Редакция», строки через CRLF, в конце CRLF", lines[0] === "Номер;Раздел;Пункт;Статус;Редакция" && lines.at(-1) === "" && !text.replace(/\r\n/g, "").includes("\n"), lines[0]);
    check("AC10: строк столько, сколько показано пунктов (32)", lines.length - 2 === 32, lines.length - 2);
    const row23 = lines.find((line) => line.startsWith('"=""2.3""";'));
    check("AC10: строка пункта: номер как текст (не дата), раздел, название, статус", Boolean(row23) && row23.includes("План ХАССП") && row23.includes("Положение о руководителе группы ХАССП") && /;(Не заполнен|Заполнен частично|Заполнен);/.test(row23), row23);
    await search(page, "группе хассп");
    const some = await download("ppk-items-search.csv");
    const someLines = some.bytes.toString("utf8").replace(/^﻿/, "").split("\r\n").filter(Boolean);
    check("AC10: только показанные поиском пункты (2 + заголовок)", someLines.length === 3 && someLines[1].startsWith('"=""2.2"""') && someLines[2].startsWith('"=""2.4"""'), someLines.slice(1).map((line) => line.slice(0, 30)));
    await search(page, "zzzz");
    check("AC10: ничего не показано — кнопка недоступна", await page.locator("[data-ppk-download-list]").isDisabled());
    await search(page, "");
  });

  // ───────────── Окно пункта ─────────────
  await step("AC11–AC15, AC8: окно пункта — раздел, статус, листание, «Дальше», ссылка, возврат", async () => {
    await openOverview(page);
    const before = await historyLength(page);
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    const dlg = dialogOf(page);
    const section = (await dlg.locator("[data-ppk-item-section]").innerText()).trim();
    check("AC12: в окне над названием — «1. Первичная информация…»", section === "1. Первичная информация, на основании которой проведен анализ опасных факторов", section);
    const chip = await statusChip(dlg);
    check("AC13: статус в шапке окна — «Не заполнен»", chip?.status === "empty" && chip.text === "Не заполнен", chip);
    const position = (await dlg.locator("[data-ppk-item-position]").innerText()).trim();
    check("AC11: «9 из 32»", position === "9 из 32", position);
    const prevLabel = await dlg.locator("[data-ppk-item-prev]").getAttribute("aria-label");
    const nextLabel = await dlg.locator("[data-ppk-item-next]").getAttribute("aria-label");
    check("AC11: подписи для диктора — номер и название соседнего пункта", prevLabel === "Предыдущий пункт: 1.8 Основные принципы ХАССП" && nextLabel === "Следующий пункт: 2.1 Политика в области безопасности пищевой продукции", { prevLabel, nextLabel });
    // «Дальше»: next unfilled after 1.9, wrapping.
    const after = [...standardOrder.slice(standardOrder.indexOf(TEXT_ITEM) + 1), ...standardOrder.slice(0, standardOrder.indexOf(TEXT_ITEM))];
    const expectedUnfilled = after.find((id) => statuses[id] !== "done");
    const unfilledHref = await dlg.locator("[data-ppk-item-next-unfilled]").getAttribute("href");
    const unfilledText = (await dlg.locator("[data-ppk-item-next-unfilled]").innerText()).trim();
    check("AC14: «Дальше: …» — следующий незаполненный после текущего", unfilledHref === `/production-control/item/${expectedUnfilled}` && /^Дальше: /.test(unfilledText), { unfilledHref, unfilledText, expectedUnfilled });
    await shot(page, "05-window-desktop-light", false);

    // AC15: copy link.
    await dismissToasts(page);
    await dlg.locator("[data-ppk-item-copy-link]").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check("AC15: в буфере — полный адрес страницы пункта", copied === `${BASE}/production-control/item/${TEXT_ITEM}`, copied);
    check("AC15: уведомление «Ссылка скопирована»", /Ссылка скопирована/.test(await toastText(page)));

    // AC11: listing keeps the same window node, replaces the address, scrolls to the top, keeps focus.
    await page.evaluate(() => {
      const node = document.querySelector("[data-ppk-item-dialog]");
      node.__ppkMark = "same-node";
      node.scrollTop = 400;
    });
    await dlg.locator("[data-ppk-item-next]").click();
    await waitItemInWindow(page, "2-1");
    await dlg.locator("[data-ppk-item-position]").filter({ hasText: "10 из 32" }).waitFor({ timeout: 30_000 });
    const sameNode = await page.evaluate(() => document.querySelector("[data-ppk-item-dialog]")?.__ppkMark === "same-node");
    check("AC11: «Следующий» — пункт 2.1 в том же окне (тот же DOM-узел)", sameNode && pathOf(page) === "/production-control/item/2-1", pathOf(page));
    check("AC11: адрес заменён — история не выросла", (await historyLength(page)) === before + 1, { before, now: await historyLength(page) });
    check("AC11: прокрутка окна — в начало", (await page.evaluate(() => document.querySelector("[data-ppk-item-dialog]").scrollTop)) === 0);
    check("AC11: фокус остался на кнопке «Следующий»", await page.evaluate(() => document.activeElement?.hasAttribute("data-ppk-item-next") === true));
    check("AC12: раздел 2.1 — «2. План ХАССП»", (await dlg.locator("[data-ppk-item-section]").innerText()).trim() === "2. План ХАССП");
    await dlg.locator("[data-ppk-item-prev]").click();
    await waitItemInWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    check("AC11: «Предыдущий» — обратно 1.9, фокус на «Предыдущем»", pathOf(page) === `/production-control/item/${TEXT_ITEM}` && (await page.evaluate(() => document.activeElement?.hasAttribute("data-ppk-item-prev") === true)));
    await closeWindowByEscape(page);
    check("AC11: закрытие после листания — на обзор", pathOf(page) === OVERVIEW, page.url());
    await page.waitForTimeout(200);
    check("AC8: фокус — на пункте 1.9", (await activeItem(page)) === TEXT_ITEM, await activeItem(page));
    const recent = await page.locator(`[data-ppk-item="${TEXT_ITEM}"]`).evaluate((node) => ({ attr: node.hasAttribute("data-ppk-recent"), cls: node.classList.contains("bg-[#eef1ff]"), bg: getComputedStyle(node).backgroundColor }));
    check("AC8: пункт коротко подсвечен", recent.attr && recent.cls, recent);
    await page.waitForTimeout(2800);
    check("AC8: подсветка снимается сама", !(await page.locator(`[data-ppk-item="${TEXT_ITEM}"]`).evaluate((node) => node.hasAttribute("data-ppk-recent") || node.classList.contains("bg-[#eef1ff]"))));

    // AC8 after listing: the last item shown gets the focus.
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    await dlg.locator("[data-ppk-item-next]").click();
    await waitItemInWindow(page, "2-1");
    await dlg.locator("[data-ppk-item-position]").filter({ hasText: "10 из 32" }).waitFor({ timeout: 30_000 });
    await dlg.locator('[data-slot="dialog-close"]').first().click();
    await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
    await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForTimeout(200);
    check("AC8: после листания фокус и подсветка — на последнем показанном (2.1); крестик — на обзор", (await activeItem(page)) === "2-1" && (await page.locator('[data-ppk-item="2-1"][data-ppk-recent]').count()) === 1, await activeItem(page));

    // First and last items: one button only.
    await openItemWindow(page, standardOrder[0]);
    await dlg.locator("[data-ppk-item-pager]").waitFor({ timeout: 30_000 });
    check("AC11: у первого пункта — только «Следующий»", (await dlg.locator("[data-ppk-item-prev]").count()) === 0 && (await dlg.locator("[data-ppk-item-next]").count()) === 1);
    await closeWindowByEscape(page);
    const lastId = standardOrder.at(-1);
    await openItemWindow(page, lastId);
    await dlg.locator("[data-ppk-item-pager]").waitFor({ timeout: 30_000 });
    check("AC11: у последнего пункта — только «Предыдущий», «32 из 32»", (await dlg.locator("[data-ppk-item-next]").count()) === 0 && (await dlg.locator("[data-ppk-item-prev]").count()) === 1 && (await dlg.locator("[data-ppk-item-position]").innerText()).trim() === "32 из 32");
    check("AC12: у приложения — «Приложения» без номера", (await dlg.locator("[data-ppk-item-section]").innerText()).trim() === "Приложения");
    await closeWindowByEscape(page);
  });

  await step("AC13, AC16, AC17: статус после сохранения, несохранённый текст, Ctrl+S", async () => {
    await openOverview(page);
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    const dlg = dialogOf(page);
    const area = dlg.locator(`[data-ppk-text="${TEXT_BLOCK}"] textarea`);
    check("AC17: подсказка на кнопке «Сохранить (Ctrl+S)»", (await dlg.locator("[data-ppk-text-save]").getAttribute("title")) === "Сохранить (Ctrl+S)");
    await area.click();
    let sent = recordSave(page, 2_000);
    await page.keyboard.press("Control+s");
    check("AC17: Ctrl+S без изменений — ничего не отправляет", (await sent) === null);
    await area.fill("Термины: ХАССП — система анализа опасностей и критических контрольных точек.");
    // AC16: closing, listing and «Дальше» ask first.
    await page.keyboard.press("Escape");
    await confirmBox(page).waitFor({ timeout: 10_000 });
    const confirmText = await confirmBox(page).innerText();
    check("AC16: Esc с несохранённым текстом — «Закрыть без сохранения?»", /Закрыть без сохранения\?/.test(confirmText) && /Не сохранять/.test(confirmText) && /Остаться/.test(confirmText), confirmText.replace(/\n/g, " | "));
    await shot(page, "06-unsaved-confirm-desktop-light", false);
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await confirmBox(page).waitFor({ state: "detached", timeout: 10_000 });
    check("AC16: «Остаться» — окно и текст на месте", (await dlg.isVisible()) && (await area.inputValue()).startsWith("Термины:") && pathOf(page) === `/production-control/item/${TEXT_ITEM}`);
    await dlg.locator("[data-ppk-item-next]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    check("AC16: листание с несохранённым — тоже спрашивает", true);
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await page.waitForTimeout(300);
    check("AC16: «Остаться» при листании — тот же пункт", pathOf(page) === `/production-control/item/${TEXT_ITEM}`);
    await dlg.locator("[data-ppk-item-next-unfilled]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    check("AC16: «Дальше» с несохранённым — тоже спрашивает", true);
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await page.waitForTimeout(300);
    check("AC16: «Остаться» при «Дальше» — тот же пункт", pathOf(page) === `/production-control/item/${TEXT_ITEM}`);
    // AC17: Ctrl+S saves; the browser «Save page» is suppressed.
    await page.evaluate(() => {
      window.__ppkSaveKey = null;
      window.addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.code === "KeyS") window.__ppkSaveKey = event.defaultPrevented;
      });
    });
    await dismissToasts(page);
    await area.click();
    sent = recordSave(page);
    await page.keyboard.press("Control+s");
    const response = await sent;
    check("AC17: Ctrl+S в поле текста документа — сохранение ушло (POST 200)", response?.status() === 200 || response?.status() === 201, response?.status());
    check("AC17: уведомление «Текст сохранён»", /Текст сохранён/.test(await toastText(page)));
    check("AC17: браузерное «Сохранить страницу» подавлено (defaultPrevented)", (await page.evaluate(() => window.__ppkSaveKey)) === true);
    await dlg.locator('[data-ppk-item-status="done"]').waitFor({ timeout: 30_000 }).catch(() => undefined);
    const chip = await statusChip(dlg);
    check("AC13: после сохранения статус в шапке — «Заполнен» без перезагрузки", chip?.status === "done" && chip.text === "Заполнен", chip);
    sent = recordSave(page, 2_000);
    await page.keyboard.press("Control+s");
    check("AC17: повторный Ctrl+S без изменений — ничего не отправляет", (await sent) === null);
    await page.keyboard.press("Escape");
    await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
    check("AC16: без изменений — закрывается без вопроса", (await confirmBox(page).count()) === 0);
    await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
    // Consent: «Не сохранять» closes / moves on.
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    await area.fill("Черновик, который не сохраняем");
    await dlg.locator("[data-ppk-item-next]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    await confirmBox(page).getByRole("button", { name: "Не сохранять", exact: true }).click();
    await waitItemInWindow(page, "2-1");
    check("AC16: «Не сохранять» при листании — переход к 2.1", pathOf(page) === "/production-control/item/2-1");
    const ghostGone = await page
      .waitForFunction(() => !document.querySelector("[data-motion-ghost]"), null, { timeout: 2_000 })
      .then(() => true, () => false);
    check("закрытое подтверждение не остаётся в странице (копия для анимации ухода исчезает за 2 с)", ghostGone);
    await dlg.locator("[data-ppk-item-prev]").click();
    await waitItemInWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    check("AC16: несохранённое не сохранилось — в поле сохранённый текст", (await area.inputValue()).startsWith("Термины:"), (await area.inputValue()).slice(0, 40));
    await area.fill("Ещё один черновик");
    await page.keyboard.press("Escape");
    await confirmBox(page).waitFor({ timeout: 10_000 });
    await confirmBox(page).getByRole("button", { name: "Не сохранять", exact: true }).click();
    await page.waitForURL((url) => url.pathname === OVERVIEW, { timeout: 30_000 });
    await dialogOf(page).waitFor({ state: "detached", timeout: 30_000 });
    check("AC16: «Не сохранять» при закрытии — окно закрыто, обзор", pathOf(page) === OVERVIEW);
    await openOverview(page);
    const statusNow = await page.locator(`[data-ppk-item="${TEXT_ITEM}"] [role="img"]`).getAttribute("aria-label");
    check("AC13: на обзоре после перезагрузки 1.9 — «Заполнен»", statusNow === "Заполнен", statusNow);
  });

  await step("AC11–AC17 на странице пункта", async () => {
    const before = await historyLength(page);
    await page.goto(`${BASE}/production-control/item/${TEXT_ITEM}`, { waitUntil: "load", timeout: 120_000 });
    await page.locator(`[data-ppk-item-page="${TEXT_ITEM}"] [data-ppk-text="${TEXT_BLOCK}"]`).waitFor({ timeout: 60_000 });
    const view = page.locator(`[data-ppk-item-page="${TEXT_ITEM}"]`);
    check("AC12: на странице — раздел над названием", (await view.locator("[data-ppk-item-section]").innerText()).trim() === "1. Первичная информация, на основании которой проведен анализ опасных факторов");
    check("AC13: на странице — статус «Заполнен»", (await statusChip(view))?.status === "done");
    check("AC11: на странице — «9 из 32» и обе кнопки", (await view.locator("[data-ppk-item-position]").innerText()).trim() === "9 из 32" && (await view.locator("[data-ppk-item-prev]").count()) === 1 && (await view.locator("[data-ppk-item-next]").count()) === 1);
    await shot(page, "07-item-page-desktop-light", false);
    const area = view.locator("textarea");
    await area.fill("");
    await area.click();
    await page.keyboard.type("Правка на странице");
    let seen = null;
    page.once("dialog", async (dialog) => {
      seen = dialog.type();
      await dialog.dismiss();
    });
    await page.reload({ timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    check("AC16: страница пункта с несохранённым — браузер спрашивает (beforeunload)", seen === "beforeunload", seen);
    check("AC16: отказ — текст на месте", (await area.inputValue()) === "Правка на странице");
    await page.locator("[data-ppk-back-to-program]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    check("AC16: «Назад к программе» с несохранённым — спрашивает", true);
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await confirmBox(page).waitFor({ state: "detached", timeout: 10_000 });
    await view.locator("[data-ppk-item-next]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    check("AC16: листание на странице с несохранённым — спрашивает", true);
    await confirmBox(page).getByRole("button", { name: "Остаться", exact: true }).click();
    await confirmBox(page).waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForTimeout(500);
    check("AC16: «Остаться» на странице — та же страница, текст на месте", pathOf(page) === `/production-control/item/${TEXT_ITEM}` && (await area.inputValue()) === "Правка на странице", pathOf(page));
    await area.click();
    const pageSave = recordSave(page);
    await page.keyboard.press("Control+s");
    check("AC17: Ctrl+S на странице пункта — сохранение ушло", [200, 201].includes((await pageSave)?.status()));
    await view.locator('[data-ppk-item-status="done"]').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    const beforePush = await historyLength(page);
    await view.locator("[data-ppk-item-next]").click();
    await page.waitForURL((url) => url.pathname === "/production-control/item/2-1", { timeout: 60_000 });
    await page.locator('[data-ppk-item-page="2-1"]').waitFor({ timeout: 60_000 });
    check("AC11: на странице «Следующий» — страница следующего пункта, не окно (история +1)", (await dialogOf(page).count()) === 0 && (await historyLength(page)) === beforePush + 1, { beforePush, now: await historyLength(page), start: before, dialogs: await dialogOf(page).count() });
    const unfilled = await page.locator('[data-ppk-item-page="2-1"] [data-ppk-item-next-unfilled]').getAttribute("href");
    check("AC14: на странице — «Дальше» к незаполненному", /^\/production-control\/item\/[\w-]+$/.test(unfilled ?? "") && unfilled !== "/production-control/item/2-1", unfilled);
    // «Не сохранять» на странице: переход полной загрузкой без второго вопроса браузера.
    await page.goBack({ waitUntil: "load", timeout: 60_000 });
    const back = page.locator(`[data-ppk-item-page="${TEXT_ITEM}"]`);
    await back.locator(`[data-ppk-text="${TEXT_BLOCK}"]`).waitFor({ timeout: 60_000 });
    await back.locator("textarea").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ещё");
    let native = null;
    const onDialog = async (dialog) => {
      native = dialog.type();
      await dialog.dismiss();
    };
    page.on("dialog", onDialog);
    await back.locator("[data-ppk-item-next]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    await confirmBox(page).getByRole("button", { name: "Не сохранять", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/production-control/item/2-1", { timeout: 60_000 }).catch(() => undefined);
    await page.locator('[data-ppk-item-page="2-1"]').waitFor({ timeout: 60_000 }).catch(() => undefined);
    page.off("dialog", onDialog);
    check("AC16: «Не сохранять» на странице — переход без второго вопроса браузера", pathOf(page) === "/production-control/item/2-1" && native === null, { path: pathOf(page), native });
  });

  await step("AC14: «Дальше» в окне заменяет адрес", async () => {
    await openOverview(page);
    const before = await historyLength(page);
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    const href = await dialogOf(page).locator("[data-ppk-item-next-unfilled]").getAttribute("href");
    const target = href.split("/").pop();
    await dialogOf(page).locator("[data-ppk-item-next-unfilled]").click();
    await waitItemInWindow(page, target);
    check("AC14: «Дальше» — переход в том же окне, адрес заменён", pathOf(page) === href && (await historyLength(page)) === before + 1, { href, before, now: await historyLength(page) });
    await closeWindowByEscape(page);
    check("AC14: закрытие после «Дальше» — на обзор", pathOf(page) === OVERVIEW);
  });

  await step("AC12, AC11: своё название раздела, удалённый из программы пункт", async () => {
    const base = await apiLayout(page);
    const renamed = { ...base, sections: base.sections.map((section) => (section.key === "primary" ? { ...section, title: "Общие сведения (стенд)" } : section)) };
    check("своё название раздела сохранено (PUT 200)", (await putLayout(page, renamed)) === 200);
    await openOverview(page);
    await openItemWindow(page, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    check("AC12: в окне — своё название раздела «1. Общие сведения (стенд)»", (await dialogOf(page).locator("[data-ppk-item-section]").innerText()).trim() === "1. Общие сведения (стенд)");
    await closeWindowByEscape(page);
    const hidden = { ...base, items: base.items.map((item) => (item.id === "1-2" ? { ...item, hidden: true } : item)) };
    check("1.2 удалён из программы (PUT 200)", (await putLayout(page, hidden)) === 200);
    await page.goto(`${BASE}/production-control/item/1-2`, { waitUntil: "load", timeout: 120_000 });
    await page.locator('[data-ppk-item-page="1-2"]').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    check("AC11: у удалённого из программы пункта листания нет", (await page.locator("[data-ppk-item-pager]").count()) === 0 && (await page.locator("[data-ppk-item-hidden]").count()) === 1);
    await page.goto(`${BASE}/production-control/item/1-1`, { waitUntil: "load", timeout: 120_000 });
    await page.locator('[data-ppk-item-page="1-1"] [data-ppk-item-pager]').waitFor({ timeout: 60_000 });
    check("AC11: удалённый пункт не листается: после 1.1 — 1.3, «1 из 31»", (await page.locator("[data-ppk-item-next]").getAttribute("data-ppk-item-next")) === "1-3" && (await page.locator("[data-ppk-item-position]").innerText()).trim() === "1 из 31");
    check("стандартная структура снова (DELETE 200)", (await page.request.delete(`${BASE}${STRUCTURE}`)).status() === 200);
  });

  // ───────────── Правка структуры: «Отменить» ─────────────
  await step("AC20: «Отменить» и Ctrl+Z", async () => {
    await openOverview(page);
    const original = normLayout(await apiLayout(page));
    await openEditor(page);
    const undo = page.locator("[data-ppk-edit-undo]");
    check("AC20: «Отменить» недоступна, пока отменять нечего", await undo.isDisabled());
    check("AC20: подсказка «Отменить последнее изменение (Ctrl+Z)»", (await undo.getAttribute("title")) === "Отменить последнее изменение (Ctrl+Z)");
    // 1) rename
    await menuAction(page, `[data-ppk-edit-item-menu="${TEXT_ITEM}"]`, "Переименовать");
    await promptBox(page).waitFor({ timeout: 10_000 });
    await page.locator("#prompt-async-input").fill("Термины и определения (стенд)");
    let saved = structureSave(page);
    await promptBox(page).getByRole("button", { name: "Сохранить", exact: true }).click();
    check("переименование сохранено (PUT 200)", (await saved)?.status() === 200);
    // 2) move up
    saved = structureSave(page);
    await menuAction(page, `[data-ppk-edit-item-menu="${TEXT_ITEM}"]`, "Выше");
    check("«Выше» сохранено (PUT 200)", (await saved)?.status() === 200);
    // 3) remove from the program
    await menuAction(page, '[data-ppk-edit-item-menu="1-6"]', "Удалить из программы");
    await confirmBox(page).waitFor({ timeout: 10_000 });
    saved = structureSave(page);
    await confirmBox(page).getByRole("button", { name: "Удалить", exact: true }).click();
    check("удаление 1.6 из программы сохранено (PUT 200)", (await saved)?.status() === 200);
    const changed = normLayout(await apiLayout(page));
    check("три правки в базе: название, порядок, удаление", changed !== original && changed.includes(`${TEXT_ITEM}:primary:Термины и определения (стенд):0`) && changed.includes("1-6:primary::1"));
    await shot(page, "08-editor-undo-desktop-light", false);
    // undo 1: removal
    saved = structureSave(page);
    await undo.click();
    check("AC20: «Отменить» — 1.6 вернулся в программу (PUT 200)", (await saved)?.status() === 200 && (await page.locator('[data-ppk-edit-item="1-6"]').count()) === 1 && (await page.locator('[data-ppk-edit-hidden-item="1-6"]').count()) === 0);
    // undo 2: Ctrl+Z — order
    await page.locator("#ppk-structure-edit-title").click();
    saved = structureSave(page);
    await page.keyboard.press("Control+z");
    check("AC20: Ctrl+Z — порядок вернулся (PUT 200)", (await saved)?.status() === 200);
    // undo 3: rename
    saved = structureSave(page);
    await undo.click();
    check("AC20: ещё «Отменить» — название вернулось (PUT 200)", (await saved)?.status() === 200);
    check("AC20: несколько шагов подряд — структура как до правок, «Отменить» снова недоступна", normLayout(await apiLayout(page)) === original && (await undo.isDisabled()));
    // Ctrl+Z inside a text field is the field's own undo, not the structure's.
    await menuAction(page, '[data-ppk-edit-item-menu="2-2"]', "Переименовать");
    await promptBox(page).waitFor({ timeout: 10_000 });
    await page.locator("#prompt-async-input").fill("x");
    const sentInField = structureSave(page);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Escape");
    check("AC20: Ctrl+Z в поле ввода структуру не трогает", (await Promise.race([sentInField, page.waitForTimeout(1500).then(() => "none")])) === "none");
    await finishEditor(page);
    await openOverview(page);
    check("AC20: после перезагрузки — прежняя структура", normLayout(await apiLayout(page)) === original && (await page.locator(`[data-ppk-item="${TEXT_ITEM}"]`).innerText()).includes("Основные понятия и определения"));
  });

  await step("AC20, AC7: свой пункт очищает историю; метка «Свой»; поиск «е»/«ё»", async () => {
    await openEditor(page);
    const undo = page.locator("[data-ppk-edit-undo]");
    let saved = structureSave(page);
    await menuAction(page, '[data-ppk-edit-item-menu="2-2"]', "Ниже");
    await saved;
    check("после «Ниже» «Отменить» доступна", !(await undo.isDisabled()));
    await page.locator('[data-ppk-edit-add="prp"]').click();
    await promptBox(page).waitFor({ timeout: 10_000 });
    await page.locator("#prompt-async-input").fill(CUSTOM_TITLE);
    saved = structureSave(page);
    await promptBox(page).getByRole("button", { name: "Добавить", exact: true }).click();
    check("свой пункт добавлен (PUT 200)", (await saved)?.status() === 200);
    check("AC20: после добавления своего пункта отменять нечего", await undo.isDisabled());
    const prpIds = await page.locator('[data-ppk-edit-section="prp"] [data-ppk-edit-item]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-ppk-edit-item")));
    customId = prpIds.find((id) => id.startsWith("c-")) ?? null;
    saved = structureSave(page);
    await menuAction(page, '[data-ppk-edit-item-menu="2-2"]', "Выше");
    await saved;
    await finishEditor(page);
    await page.locator(`[data-ppk-item="${customId}"]`).waitFor({ timeout: 60_000 });
    const badges = await page.locator("[data-ppk-custom-badge]").evaluateAll((nodes) => nodes.map((node) => node.closest("[data-ppk-item]")?.getAttribute("data-ppk-item")));
    check("AC7: метка «Свой» — у своего пункта и только у него", badges.length === 1 && badges[0] === customId && (await page.locator("[data-ppk-custom-badge]").first().innerText()).trim() === "Свой", badges);
    await search(page, "учет холодильник");
    check("AC1: «учет» находит «Учёт…» («ё» = «е»)", JSON.stringify(await visibleIds(page)) === JSON.stringify([customId]), await visibleIds(page));
    await shot(page, "09-custom-badge-search-desktop-light", false);
    await search(page, "");
  });

  await step("AC17: Ctrl+S в своём пункте", async () => {
    await openItemWindow(page, customId, `[data-ppk-custom-text="${customId}"]`);
    const dlg = dialogOf(page);
    const area = dlg.locator(`[data-ppk-custom-text="${customId}"] textarea`);
    check("AC17: подсказка «Сохранить (Ctrl+S)» у своего пункта", (await dlg.locator("[data-ppk-custom-save]").getAttribute("title")) === "Сохранить (Ctrl+S)");
    await area.click();
    let sent = itemSave(page, customId, 2_000);
    await page.keyboard.press("Control+s");
    check("AC17: Ctrl+S без изменений — ничего", (await sent) === null);
    await area.fill("Температуру холодильников записываем два раза в смену.");
    await dismissToasts(page);
    sent = itemSave(page, customId);
    await page.keyboard.press("Control+s");
    check("AC17: Ctrl+S в своём пункте — сохранение ушло (PUT 200)", (await sent)?.status() === 200);
    check("AC17: уведомление «Текст сохранён»", /Текст сохранён/.test(await toastText(page)));
    await dlg.locator('[data-ppk-item-status="done"]').waitFor({ timeout: 30_000 }).catch(() => undefined);
    check("AC13: статус своего пункта — «Заполнен» без перезагрузки", (await statusChip(dlg))?.status === "done");
    await closeWindowByEscape(page);
  });

  await step("AC20: ошибка сохранения и сброс очищают историю", async () => {
    await openOverview(page);
    await openEditor(page);
    const undo = page.locator("[data-ppk-edit-undo]");
    let saved = structureSave(page);
    await menuAction(page, '[data-ppk-edit-item-menu="2-3"]', "Выше");
    await saved;
    check("после правки «Отменить» доступна", !(await undo.isDisabled()));
    expected500 = 1;
    await page.route(`**${STRUCTURE}`, (route) =>
      route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"stand failure"}' }) : route.continue(),
    );
    const failedSave = structureSave(page);
    await menuAction(page, '[data-ppk-edit-item-menu="2-5"]', "Выше");
    await failedSave;
    await page.waitForTimeout(800);
    check("AC20: после ошибки сохранения отменять нечего", await undo.isDisabled());
    await page.unroute(`**${STRUCTURE}`);
    saved = structureSave(page);
    await menuAction(page, '[data-ppk-edit-item-menu="2-3"]', "Ниже");
    await saved;
    check("новая правка — «Отменить» снова доступна", !(await undo.isDisabled()));
    await page.locator("[data-ppk-edit-reset]").click();
    await confirmBox(page).waitFor({ timeout: 10_000 });
    saved = structureSave(page);
    await confirmBox(page).getByRole("button", { name: "Вернуть", exact: true }).click();
    await saved;
    await page.waitForTimeout(500);
    check("AC20: после «Вернуть стандартную структуру» отменять нечего", await undo.isDisabled());
    await finishEditor(page);
  });

  // ───────────── Тёмная тема и телефон ─────────────
  const storageState = await desk.storageState();
  await step("AC22: тёмная тема на ПК — обзор, окно, подсветка возврата", async () => {
    const context = await newContext(browser, { theme: "dark", storageState });
    const dark = await context.newPage();
    watchErrors(dark, errors);
    await openOverview(dark);
    await shot(dark, "10-overview-desktop-dark");
    const nextBadge = await contrastOf(dark.locator("[data-ppk-next-badge]").first());
    check("тёмная тема: метка «Следующий» читается (контраст ≥ 3)", nextBadge.ratio >= 3, nextBadge);
    await search(dark, "хассп");
    await shot(dark, "11-search-desktop-dark", false);
    await search(dark, "");
    await openItemWindow(dark, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
    const chip = await contrastOf(dark.locator("[data-ppk-item-dialog] [data-ppk-item-status]"));
    check("тёмная тема: статус в шапке окна читается (контраст ≥ 3)", chip.ratio >= 3, chip);
    const position = await contrastOf(dark.locator("[data-ppk-item-dialog] [data-ppk-item-position]"));
    check("тёмная тема: «N из M» читается (контраст ≥ 3)", position.ratio >= 3, position);
    await shot(dark, "12-window-desktop-dark", false);
    await closeWindowByEscape(dark);
    await dark.waitForTimeout(600);
    const highlight = await contrastOf(dark.locator(`[data-ppk-item="${TEXT_ITEM}"] span.min-w-0`));
    const background = await dark.locator(`[data-ppk-item="${TEXT_ITEM}"]`).evaluate((node) => getComputedStyle(node).backgroundColor);
    check("тёмная тема: подсветка возврата тёмная, текст читается (контраст ≥ 3)", highlight.ratio >= 3 && background !== "rgb(238, 241, 255)", { highlight, background });
    await context.close();
  });

  for (const theme of ["light", "dark"]) {
    await step(`AC9, AC22: телефон 390 px (${theme})`, async () => {
      const context = await newContext(browser, { mobile: true, theme, storageState });
      const phone = await context.newPage();
      watchErrors(phone, errors);
      await openOverview(phone);
      const nav = await phone.locator("[data-ppk-sections-nav]").evaluate((node) => ({
        rows: new Set([...node.querySelectorAll("[data-ppk-section-link]")].map((link) => link.offsetTop)).size,
        scrolls: node.scrollWidth > node.clientWidth,
        width: window.innerWidth,
      }));
      check(`телефон (${theme}): ширина 390 px`, nav.width === 390, nav.width);
      check(`AC9 (${theme}): строка разделов — одна, прокручивается вбок`, nav.rows === 1 && nav.scrolls, nav);
      check(`AC9 (${theme}): страница не шире экрана`, (await overflow(phone)) <= 0, await overflow(phone));
      check(`телефон (${theme}): подсказки «/» нет`, !(await phone.locator("[data-ppk-search] [data-search-shortcut]").isVisible()));
      const searchRow = await phone.locator("[data-ppk-search]").evaluate((row) => {
        const box = (node) => node.getBoundingClientRect();
        const input = box(row.querySelector("input"));
        const buttons = [...row.querySelectorAll("button[data-ppk-download-list], button[data-ppk-collapse-all]")].map(box);
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        return { inputWidth: Math.round(input.width), overlaps: buttons.filter((button) => hit(input, button)).length };
      });
      check(`AC9 (${theme}): поле поиска во всю строку и не наезжает на кнопки`, searchRow.overlaps === 0 && searchRow.inputWidth >= 300, searchRow);
      const hint = await placeholderFit(phone.locator("[data-ppk-search] input"));
      check(`телефон (${theme}): длинная подсказка в поле поиска кончается многоточием, а не обрезанной буквой`, hint.longer && hint.textOverflow === "ellipsis", hint);
      await shot(phone, `13-overview-phone-${theme}`);
      await openItemWindow(phone, TEXT_ITEM, `[data-ppk-text="${TEXT_BLOCK}"]`);
      check(`телефон (${theme}): окно пункта не шире экрана`, (await overflow(phone)) <= 0);
      const header = await phone.locator("[data-ppk-item-dialog]").evaluate((dialog) => {
        const close = [...dialog.querySelectorAll("button")].find((button) => button.querySelector(".sr-only")?.textContent?.trim() === "Закрыть");
        const label = dialog.querySelector("[data-ppk-item-section]");
        if (!close || !label) return { found: false };
        const closeBox = close.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()].filter((line) => line.top < closeBox.bottom && closeBox.top < line.bottom);
        return { found: true, closeLeft: Math.round(closeBox.left), textRight: Math.round(Math.max(0, ...lines.map((line) => line.right))) };
      });
      check(`телефон (${theme}): раздел в шапке окна не заходит под крестик`, header.found && header.textRight <= header.closeLeft, header);
      const pager = await phone.locator("[data-ppk-item-dialog] [data-ppk-item-pager]").boundingBox();
      check(`телефон (${theme}): листание помещается в окно`, Boolean(pager) && pager.x >= 0 && pager.x + pager.width <= 390, pager);
      await shot(phone, `14-window-phone-${theme}`, false);
      await closeWindowByEscape(phone);
      await context.close();
    });
  }

  await step("AC13: API статусов — права и заголовки", async () => {
    const api = await apiStatuses(page);
    // Маршрут ставит «private, no-store» (тест маршрута); next.config.ts заменяет Cache-Control
    // всех API на ещё более строгий «no-store, no-cache, …». Проверяем главное: ответ не кэшируется.
    const cache = api.headers["cache-control"] ?? "";
    check("AC13: руководитель — 200, статусы пунктов, ответ не кэшируется (no-store)", api.status === 200 && Object.keys(api.body?.statuses ?? {}).length >= 32 && /(^|,\s*)no-store(\s*,|$)/.test(cache), { status: api.status, cache });
    const anonymous = await pwRequest.newContext({ baseURL: BASE });
    const anon = await anonymous.get(STATUSES, { maxRedirects: 0 });
    check("AC13: без входа — 401/403", [401, 403].includes(anon.status()), anon.status());
    await anonymous.dispose();
    const cookContext = await newContext(browser);
    const cook = await cookContext.newPage();
    await login(cook, data.cook);
    const cookStatus = (await cook.request.get(`${BASE}${STATUSES}`, { maxRedirects: 0 })).status();
    check("AC13: сотрудник без доступа к ППК — 401/403", [401, 403].includes(cookStatus), cookStatus);
    await cookContext.close();
  });

  // ───────────── Фаза B: всё заполнено ─────────────
  await step("AC18, AC6, AC5, AC14: всё заполнено", async () => {
    if (!FILL_ALL || !existsSync(FILL_ALL)) throw new Error("fill-all script is missing");
    // Custom items must be filled or removed for «all filled»: the one from above is filled already.
    const summary = fillAll("fill");
    console.log(summary);
    await openOverview(page);
    const ready = await readiness(page);
    check("всё заполнено: «Заполнено пунктов: N из N»", ready.done === ready.total && ready.total > 0, ready.text);
    const complete = page.locator("[data-ppk-program-complete]");
    check("AC18: карточка «Программа заполнена» вместо «Следующего пункта»", (await complete.count()) === 1 && (await page.locator("[data-ppk-next-item]").count()) === 0 && /Программа заполнена/.test(await complete.innerText()));
    check("AC18: «Утвердить версию программы» → /production-control/program", (await complete.locator("[data-ppk-complete-approve]").getAttribute("href")) === "/production-control/program" && /Утвердить версию программы/.test(await complete.locator("[data-ppk-complete-approve]").innerText()));
    check("AC18: «Скачать ППК (PDF)» → PDF программы", (await complete.locator("[data-ppk-complete-pdf]").getAttribute("href")) === "/api/production-control/program/pdf" && /Скачать ППК \(PDF\)/.test(await complete.locator("[data-ppk-complete-pdf]").innerText()));
    check("AC6: всё заполнено — метки «Следующий» нет", (await page.locator("[data-ppk-next-badge]").count()) === 0);
    const sections = await sectionsOfItems(page);
    check("AC5: у заполненных разделов — галочка в карточке и в строке разделов", sections.length > 0 && sections.every((section) => section.done) && (await page.locator("[data-ppk-sections-nav] [data-ppk-section-done]").count()) === sections.length, sections.map((section) => `${section.key}: ${section.progress}`));
    await shot(page, "15-overview-all-filled-desktop-light");
    const firstId = (await allIds(page))[0];
    await openItemWindow(page, firstId);
    await dialogOf(page).locator("[data-ppk-item-all-filled]").waitFor({ timeout: 30_000 });
    check("AC14: всё заполнено — «Все пункты программы заполнены»", /Все пункты программы заполнены/.test(await dialogOf(page).locator("[data-ppk-item-all-filled]").innerText()) && (await dialogOf(page).locator("[data-ppk-item-next-unfilled]").count()) === 0);
    await shot(page, "16-window-all-filled-desktop-light", false);
    await closeWindowByEscape(page);
    for (const theme of ["dark"]) {
      const context = await newContext(browser, { theme, storageState });
      const view = await context.newPage();
      await openOverview(view);
      const approve = await contrastOf(view.locator("[data-ppk-complete-approve]"));
      const title = await contrastOf(view.locator("[data-ppk-program-complete] h2"));
      check("тёмная тема: «Программа заполнена» читается (контраст ≥ 3)", approve.ratio >= 3 && title.ratio >= 3, { approve, title });
      await shot(view, "17-overview-all-filled-desktop-dark", false);
      await context.close();
    }
    const phoneContext = await newContext(browser, { mobile: true, theme: "light", storageState });
    const phone = await phoneContext.newPage();
    await openOverview(phone);
    check("телефон: «Программа заполнена» помещается", (await overflow(phone)) <= 0);
    await shot(phone, "18-overview-all-filled-phone-light", false);
    await phoneContext.close();
  });

  await step("сброс стенда", async () => {
    if (FILL_ALL && existsSync(FILL_ALL)) console.log(fillAll("reset"));
    const layout = await apiLayout(page);
    for (const item of layout?.items ?? []) {
      if (item.custom) await page.request.delete(`${BASE}${STRUCTURE}/items/${item.id}`);
    }
    await page.request.delete(`${BASE}${STRUCTURE}`);
    sql(`delete from "PpkRecord" where "organizationId"=${quote(data.orgId)}`);
    check("стенд сброшен: записей ППК нет", sql(`select count(*) from "PpkRecord" where "organizationId"=${quote(data.orgId)}`) === "0");
  });

  check("нет ошибок в консоли и на странице", errors.length === 0, errors.slice(0, 8));
  await browser.close();
  writeFileSync(path.join(OUT, "live-check.json"), JSON.stringify({ base: BASE, passed: results.filter((r) => r.ok).length, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(2);
});
