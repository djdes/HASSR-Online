/*
 * Отказы API загрузчика ВСД (spec mercury-journal-load-2026-12-04, AC5 и AC1): настоящие HTTP-запросы
 * под настоящими сессиями к GET/POST /api/journal-documents/[id]/mercury и POST /api/mercury/refresh.
 *   • официант без доступа к журналу, «только читать», контроль-группа — 403;
 *   • «Стандарт» (Меркурия в тарифе нет) — 402;
 *   • повар с правом записи — список отдаётся, ВСД после всех отказов на месте; загрузка проходит,
 *     а `withdraw: true` от повара не гасит (гасит только руководство).
 *   • «только читать» и контроль-группа видят журнал, но без полосы и пункта Меркурия.
 *   • повар точки А: журнал точки Б — 404 на список, загрузку и «Обновить» (точку проверяет сам
 *     маршрут, document-point-access.test.ts); свой журнал — 200; ВСД точки Б остаётся невнесённым.
 *
 *   SMOKE_DATA="$(npx tsx .agent/tasks/mercury-journal-load-2026-12-04/raw/api-fixture.ts | tail -1)" \
 *     node .agent/tasks/mercury-journal-load-2026-12-04/raw/api-refusals.cjs
 */
const { chromium } = require("playwright");

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3005";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("только локальный сервер");
const data = JSON.parse(process.env.SMOKE_DATA || "{}");
if (!data.users?.cook) throw new Error("нет SMOKE_DATA");

let failed = 0;
function check(label, ok, extra) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra).slice(0, 400)}` : ""}`);
}

const OK_CHECK = { decision: "accept", transportOk: true, documentsOk: true, packagingOk: true, organolepticOk: true };

async function login(browser, email) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "ru-RU" });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 180_000 });
  await page.fill("#email", email);
  await page.fill("#password", data.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  return { context, page };
}

/** Три запроса загрузчика: статусы ответов. */
async function hit(page, scope) {
  const list = await page.request.get(`${BASE}/api/journal-documents/${scope.docId}/mercury`);
  const load = await page.request.post(`${BASE}/api/journal-documents/${scope.docId}/mercury`, {
    data: { items: [{ vetDocumentId: scope.vsdId, check: OK_CHECK }], withdraw: true },
  });
  const refresh = await page.request.post(`${BASE}/api/mercury/refresh`, { data: { documentId: scope.docId } });
  return { list: list.status(), load: load.status(), refresh: refresh.status() };
}

/** Есть ли в журнале полоса или пункт Меркурия. */
async function journalShowsMercury(page, docId) {
  const response = await page.goto(`${BASE}/journals/incoming_raw_materials_control/documents/${docId}`, { waitUntil: "load", timeout: 180_000 });
  await page.waitForTimeout(1500);
  const strip = await page.getByTestId("acceptance-mercury-strip").count();
  const addButton = page.getByRole("button", { name: /^Добавить/ }).first();
  let menuItem = 0;
  if (await addButton.isVisible().catch(() => false)) {
    await addButton.click().catch(() => undefined);
    menuItem = await page.getByRole("menuitem", { name: /Из Меркурия/ }).count();
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  return { status: response?.status() ?? 0, strip, menuItem, addButton: await addButton.count() };
}

(async () => {
  // The project pins its own Playwright: use the machine's Chromium, as browser-check.cjs does.
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--headless=new", "--no-sandbox"] });
  try {
    check("фикстура: на пробном Меркурий есть, на «Стандарте» нет, организация не закрыта", data.plan.trialHasMercury && !data.plan.standardHasMercury && !data.plan.standardLocked, data.plan);

    for (const key of ["waiter", "reader", "control"]) {
      const s = await login(browser, data.users[key]);
      const got = await hit(s.page, data.trial);
      check(`${key}: список, загрузка и «Обновить» — 403`, got.list === 403 && got.load === 403 && got.refresh === 403, got);
      if (key !== "waiter") {
        const seen = await journalShowsMercury(s.page, data.trial.docId);
        check(`${key}: журнал открывается, полосы и пункта Меркурия нет`, seen.status === 200 && seen.strip === 0 && seen.menuItem === 0, seen);
      }
      await s.context.close();
    }

    const standard = await login(browser, data.users.standard);
    const got = await hit(standard.page, data.standard);
    check("«Стандарт» (Меркурия нет в тарифе): список, загрузка и «Обновить» — 402", got.list === 402 && got.load === 402 && got.refresh === 402, got);
    await standard.context.close();

    const cook = await login(browser, data.users.cook);
    const list = await cook.page.request.get(`${BASE}/api/journal-documents/${data.trial.docId}/mercury`);
    const listBody = await list.json().catch(() => null);
    const listed = (listBody?.waybills ?? []).flatMap((waybill) => waybill.items.map((item) => item.id));
    check(
      "повар: список отдаётся, ВСД на месте после всех отказов, гасить не может",
      list.status() === 200 && listed.includes(data.trial.vsdId) && listBody?.canWithdraw === false && listBody?.isManagement === false,
      { status: list.status(), listed, canWithdraw: listBody?.canWithdraw },
    );
    const load = await cook.page.request.post(`${BASE}/api/journal-documents/${data.trial.docId}/mercury`, {
      data: { items: [{ vetDocumentId: data.trial.vsdId, check: OK_CHECK }], withdraw: true },
    });
    const loadBody = await load.json().catch(() => null);
    check(
      "повар: загрузка проходит, а withdraw: true не гасит (команд 0)",
      load.status() === 200 && loadBody?.loaded?.length === 1 && loadBody?.queued === 0 && loadBody?.withdrawn === false,
      { status: load.status(), loadBody },
    );
    const again = await cook.page.request.post(`${BASE}/api/journal-documents/${data.trial.docId}/mercury`, {
      data: { items: [{ vetDocumentId: data.trial.vsdId, check: OK_CHECK }] },
    });
    const againBody = await again.json().catch(() => null);
    check("повар: повтор того же ВСД — 409 already_loaded", again.status() === 409 && againBody?.code === "already_loaded", { status: again.status(), againBody });
    const noReason = await cook.page.request.post(`${BASE}/api/journal-documents/${data.trial.docId}/mercury`, {
      data: { items: [{ vetDocumentId: data.trial.vsdId, check: { ...OK_CHECK, decision: "reject" } }] },
    });
    check("повар: запрос без проверки и строки — 400", (await cook.page.request.post(`${BASE}/api/journal-documents/${data.trial.docId}/mercury`, { data: { items: [{ vetDocumentId: data.trial.vsdId }] } })).status() === 400);
    check("повар: уже внесённый ВСД с отказом — 409, а не запись", noReason.status() === 409, noReason.status());
    await cook.context.close();

    const pointCook = await login(browser, data.users.pointA);
    const ownList = await pointCook.page.request.get(`${BASE}/api/journal-documents/${data.points.docA}/mercury`);
    check("повар точки А: список своего журнала — 200", ownList.status() === 200, ownList.status());
    const foreign = await hit(pointCook.page, { docId: data.points.docB, vsdId: data.points.vsdB });
    check("повар точки А: журнал точки Б — список, загрузка и «Обновить» — 404", foreign.list === 404 && foreign.load === 404 && foreign.refresh === 404, foreign);
    await pointCook.context.close();

    const pointsManager = await login(browser, data.users.pointsManager);
    const pointBList = await pointsManager.page.request.get(`${BASE}/api/journal-documents/${data.points.docB}/mercury`);
    const pointBBody = await pointBList.json().catch(() => null);
    const pointBListed = (pointBBody?.waybills ?? []).flatMap((waybill) => waybill.items.map((item) => item.id));
    check(
      "руководитель всех точек: журнал точки Б — 200, ВСД точки Б не внесён после отказа",
      pointBList.status() === 200 && pointBListed.includes(data.points.vsdB),
      { status: pointBList.status(), pointBListed },
    );
    await pointsManager.context.close();
  } finally {
    await browser.close();
  }
  console.log(failed === 0 ? "RESULT: all checks passed" : `RESULT: ${failed} check(s) failed`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
