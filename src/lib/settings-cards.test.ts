import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SETTINGS_CARDS, settingsCardsFor } from "./settings-cards";
import { NAV_SECTIONS, navAllows, visibleSettingsCards, type NavActor, type NavFacts } from "./app-nav";

/**
 * Карточки бывшего хаба `/settings` (до 2026-10-16). Хаб растворился в
 * разделах — ни одна настройка не должна потеряться: каждая теперь либо
 * вкладка раздела, либо пункт (вкладка пункта) меню раздела, либо подробный
 * редактор пункта (его `match`, ссылка — с самой страницы пункта), либо
 * карточка на «Настройке журналов» / «Остальном».
 */
const FORMER_HUB_HREFS = [
  "/settings/onboarding",
  "/settings/organization",
  "/settings/areas",
  "/settings/buildings",
  "/settings/equipment",
  "/settings/users",
  "/settings/staff-hierarchy",
  "/settings/position-staff-visibility",
  "/settings/journals",
  "/settings/names",
  "/settings/journal-pipelines",
  "/settings/journal-flow",
  "/settings/role-presets",
  "/settings/journal-periods",
  "/settings/products",
  "/settings/phone",
  "/settings/kiosk",
  "/settings/auto-journals",
  "/settings/schedule",
  "/settings/journal-access",
  "/settings/journal-responsibles",
  "/settings/journal-task-mode",
  "/settings/onboarding-template",
  "/settings/journal-checklists",
  "/settings/task-visibility",
  "/settings/journals-by-position",
  "/settings/journal-bonuses",
  "/settings/notifications",
  "/settings/webhooks",
  "/settings/calendar",
  "/settings/security",
  "/settings/balance",
  "/settings/subscription",
  "/settings/services",
  "/orders",
  "/settings/audit",
  "/settings/compliance",
  "/settings/experimental",
  "/settings/inspector-portal",
  "/sanpin",
  "/settings/api",
  "/settings/integrations/tasksflow",
  "/settings/backup",
  "/settings/accounting",
  "/settings/consultant",
  "/settings/partner",
  "/settings/master-cabinet",
  "/settings/appearance",
];

type Catalog = Record<string, unknown>;

function catalog(locale: string): Catalog {
  const file = join(process.cwd(), "src", "i18n", "messages", `${locale}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Catalog;
}

function dig(source: Catalog, path: string[]): unknown {
  return path.reduce<unknown>(
    (node, key) => (node && typeof node === "object" ? (node as Catalog)[key] : undefined),
    source,
  );
}

/** Адреса вкладок разделов и пунктов меню раздела (с их вкладками) — всё, куда ведёт меню. */
function navMenuHrefs(): string[] {
  return NAV_SECTIONS.flatMap((section) => [
    ...section.tabs.map((tab) => tab.href),
    ...(section.menu ?? []).flatMap((group) =>
      group.items.flatMap((item) => [item.href, ...(item.tabs ?? []).map((tab) => tab.href)]),
    ),
  ]);
}

/** Подробные редакторы пунктов меню: пути из `match` пункта (подсвечивают его). */
function menuEditorHrefs(): string[] {
  return NAV_SECTIONS.flatMap((section) =>
    (section.menu ?? []).flatMap((group) => group.items.flatMap((item) => item.match ?? [])),
  );
}

// «Сложность журналов» и «Нагрузка сотрудников» убраны (владелец, 2026-11-23): было 51.
// «Права доступа» сняты (AC15, 2026-12-18): права задаёт «Роль» — было 49.
test("все 48 карточек бывшего хаба на месте — вкладкой, пунктом меню, редактором пункта или карточкой", () => {
  assert.equal(FORMER_HUB_HREFS.length, 48);
  const tabHrefs = navMenuHrefs();
  const editorHrefs = menuEditorHrefs();
  const cardHrefs = SETTINGS_CARDS.map((card) => card.href);
  const missing = FORMER_HUB_HREFS.filter(
    (href) => !tabHrefs.includes(href) && !editorHrefs.includes(href) && !cardHrefs.includes(href),
  );
  assert.deepEqual(missing, []);
});

test("карточка не дублирует вкладку и не повторяется", () => {
  const tabHrefs = new Set(navMenuHrefs());
  const seen = new Set<string>();
  for (const card of SETTINGS_CARDS) {
    assert.ok(!tabHrefs.has(card.href), `${card.id} уже вкладка`);
    assert.ok(!seen.has(card.href), `${card.id} повторяется`);
    seen.add(card.href);
  }
});

test("у каждой карточки есть название и описание во всех языках", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = catalog(locale);
    for (const card of SETTINGS_CARDS) {
      for (const field of ["title", "description"]) {
        const value = dig(messages, ["settingsManagement", "home", "cards", card.id, field]);
        assert.equal(typeof value, "string", `${locale}: ${card.id}.${field}`);
        assert.ok((value as string).length > 0, `${locale}: ${card.id}.${field}`);
      }
    }
  }
});

test("карточки раздаются по страницам разделов в своём порядке", () => {
  assert.deepEqual(
    settingsCardsFor("journals", "tasks").map((card) => card.href),
    [
      "/settings/journal-task-mode",
      "/settings/journal-flow",
      "/settings/task-visibility",
      "/settings/journal-bonuses",
    ],
  );
  assert.ok(settingsCardsFor("more").some((card) => card.href === "/capa"));
});

test("карточки сотрудников и точек стали пунктами меню своих разделов (2026-10-17)", () => {
  const menuOf = (key: string) =>
    (NAV_SECTIONS.find((section) => section.key === key)?.menu ?? []).flatMap((group) =>
      group.items.flatMap((item) => [item.href, ...(item.tabs ?? []).map((tab) => tab.href)]),
    );
  for (const href of [
    "/settings/staff-hierarchy",
    "/settings/position-staff-visibility",
    "/settings/phone",
    "/settings/journal-responsibles",
  ]) {
    assert.ok(menuOf("staff").includes(href), href);
  }
  // «Доступ и права» (2026-10-18) — одна страница: прежние страницы прав —
  // её подробные редакторы (`match` пункта), ссылки на них стоят в её блоках.
  // С 2026-10-28 пункт — в «Офисе» (эскиз: «Офис → Права, доступ»).
  // «Права доступа» сняты (AC15): ни редактора, ни ссылки.
  const access = (NAV_SECTIONS.find((section) => section.key === "office")?.menu ?? [])
    .flatMap((group) => group.items)
    .find((item) => item.id === "access");
  const accessPage = readFileSync(join(process.cwd(), "src", "components", "staff", "access-page-client.tsx"), "utf8");
  for (const href of [
    "/settings/role-presets",
    "/settings/journal-access",
    "/settings/journals-by-position",
  ]) {
    assert.ok(access?.match?.includes(href), href);
    assert.ok(accessPage.includes(`href="${href}"`), `ссылка на ${href} со страницы «Доступ и права»`);
  }
  assert.ok(!access?.match?.includes("/settings/permissions"));
  assert.ok(!accessPage.includes("/settings/permissions"));
  for (const href of ["/settings/print-agent", "/settings/kiosk", "/settings/products"]) {
    assert.ok(menuOf("points").includes(href), href);
  }
  // Мастер-кабинет (2026-10-28) — пункт «Моей компании» (эскиз, лист 2).
  assert.ok(menuOf("company").includes("/settings/master-cabinet"));
  assert.deepEqual(
    [...new Set(SETTINGS_CARDS.map((card) => card.section))].sort(),
    ["journals", "more"],
  );
});

// ---- Два уровня настроек (этап 3, AC16) -----------------------------------

const owner: NavActor = { role: "owner", permissionPreset: "admin" };
const headChef: NavActor = { role: "head_chef", permissionPreset: "head_chef" };
const viewPartner: NavActor = { role: "owner", permissionPreset: "admin", partnerAccess: { level: "view" } };
const editPartner: NavActor = { role: "owner", permissionPreset: "admin", partnerAccess: { level: "edit" } };
const facts: NavFacts = { checklists: true };

/** Карточки настроек всей организации — только «Администратору». */
const ORG_ADMIN_CARD_HREFS = [
  "/settings/integrations/tasksflow",
  "/settings/integrations/mercury",
  "/settings/integrations/edo",
  "/settings/integrations/iiko",
  "/settings/integrations/poster",
  "/settings/integrations/1c",
  "/settings/webhooks",
  "/settings/calendar",
  "/settings/backup",
  "/settings/accounting",
  "/settings/audit",
  "/settings/experimental",
];

/** Рабочие настройки журналов и задач — и заведующей. */
const OPERATIONAL_CARD_HREFS = [
  "/settings/journal-pipelines",
  "/settings/journal-checklists",
  "/settings/journal-flow",
  "/settings/task-visibility",
];

function cardOf(href: string) {
  const card = SETTINGS_CARDS.find((item) => item.href === href);
  assert.ok(card, href);
  return card;
}

function sees(actor: NavActor, href: string): boolean {
  const card = cardOf(href);
  return navAllows(actor, card.href, card.access, facts);
}

test("12 карточек «Администратора»: заведующей и партнёру на просмотр — нет", () => {
  for (const href of ORG_ADMIN_CARD_HREFS) {
    assert.deepEqual(cardOf(href).access, { kind: "orgAdmin" }, href);
    assert.equal(sees(owner, href), true, `владелец: ${href}`);
    assert.equal(sees(editPartner, href), true, `партнёр с правкой: ${href}`);
    assert.equal(sees(headChef, href), false, `заведующая: ${href}`);
    assert.equal(sees(viewPartner, href), false, `партнёр на просмотр: ${href}`);
  }
});

test("4 рабочие карточки: заведующей — да, партнёру на просмотр — нет", () => {
  for (const href of OPERATIONAL_CARD_HREFS) {
    assert.deepEqual(cardOf(href).access, { kind: "manage" }, href);
    assert.equal(sees(owner, href), true, `владелец: ${href}`);
    assert.equal(sees(headChef, href), true, `заведующая: ${href}`);
    assert.equal(sees(editPartner, href), true, `партнёр с правкой: ${href}`);
    assert.equal(sees(viewPartner, href), false, `партнёр на просмотр: ${href}`);
  }
  const headChefCards = visibleSettingsCards(headChef, facts).map((card) => card.href);
  for (const href of OPERATIONAL_CARD_HREFS) assert.ok(headChefCards.includes(href), href);
  for (const href of ORG_ADMIN_CARD_HREFS) assert.ok(!headChefCards.includes(href), href);
});

test("«Партнёрская программа» и «Консультант» — только прямому «Администратору», не партнёру", () => {
  for (const href of ["/settings/partner", "/settings/consultant"]) {
    assert.deepEqual(cardOf(href).access, { kind: "orgAdminDirect" }, href);
    assert.equal(sees(owner, href), true, `владелец: ${href}`);
    assert.equal(sees(viewPartner, href), false, `партнёр на просмотр: ${href}`);
    assert.equal(sees(editPartner, href), false, `партнёр с правкой: ${href}`);
    assert.equal(sees(headChef, href), false, `заведующая: ${href}`);
  }
});
