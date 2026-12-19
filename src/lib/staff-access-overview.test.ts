import assert from "node:assert/strict";
import test from "node:test";

import { NAV_SECTIONS } from "@/lib/app-nav";
import {
  ACCESS_SECTIONS,
  personNavFacts,
  personPreset,
  personSections,
  presetHolders,
  presetSections,
  type AccessPerson,
} from "@/lib/staff-access-overview";

const visibleKeys = (map: Record<string, string>, state = "visible") =>
  Object.entries(map)
    .filter(([, value]) => value === state)
    .map(([key]) => key);

test("разделы — те же девять, что в меню, в его порядке", () => {
  assert.deepEqual(
    ACCESS_SECTIONS.map((section) => section.key),
    NAV_SECTIONS.map((section) => section.key)
  );
});

test("набор у руководства: администратор видит всё, заведующая — всё, кроме «Моей компании»", () => {
  const admin = presetSections("admin", null);
  assert.deepEqual(visibleKeys(admin), NAV_SECTIONS.map((section) => section.key));
  assert.deepEqual(visibleKeys(admin, "depends"), []);
  const headChef = presetSections("head_chef", null);
  assert.equal(headChef.company, "hidden");
  assert.deepEqual(
    visibleKeys(headChef),
    NAV_SECTIONS.map((section) => section.key).filter((key) => key !== "company"),
  );
});

test("набор у сотрудника: повару — «Новости» и чек-листы по личному доступу", () => {
  const cook = presetSections("cook", null);
  // «Новости, статьи, обзоры экспертов» открыты всем — от набора не зависят.
  assert.deepEqual(visibleKeys(cook), ["news"]);
  assert.deepEqual(visibleKeys(cook, "depends"), ["checklists"]);
});

test("контроль-группа у сотрудника: команда, журналы, чек-листы и «Пришла проверка»", () => {
  const control = presetSections("control_group", null);
  assert.deepEqual(visibleKeys(control), ["staff", "journals", "checklists", "news", "inspection"]);
  assert.deepEqual(visibleKeys(control, "depends"), []);
});

test("настройки организации для набора меняют и разделы", () => {
  // Повару организация дала «Проверку выполненных задач» — откроются журналы и проверка.
  const cook = presetSections("cook", { cook: ["mini.tasks", "tasks.verify"] });
  assert.ok(visibleKeys(cook).includes("journals"));
  assert.ok(visibleKeys(cook).includes("inspection"));
});


function person(over: Partial<AccessPerson>): AccessPerson {
  return {
    id: "p",
    role: "cook",
    permissionPreset: null,
    checklistAcl: { migrated: true, row: undefined },
    ...over,
  };
}

test("разделы человека: чек-листы — по его доступу к журналу, руководство — всё", () => {
  assert.deepEqual(personSections(person({}), null), ["news"]);
  assert.deepEqual(
    personSections(
      person({
        checklistAcl: {
          migrated: true,
          row: { templateCode: "custom_checklists", canRead: true, canWrite: true, canFinalize: false },
        },
      }),
      null
    ),
    ["checklists", "news"]
  );
  // Не перешёл на ACL — видит все журналы, в том числе чек-листы.
  assert.deepEqual(personSections(person({ checklistAcl: { migrated: false, row: undefined } }), null), ["checklists", "news"]);
  assert.deepEqual(
    personSections(person({ role: "manager" }), null),
    NAV_SECTIONS.map((section) => section.key)
  );
  // Управляющая с набором «Повар» — по роли всё равно руководство, но без «Моей компании».
  const managerCook = personSections(person({ role: "manager", permissionPreset: "cook" }), null);
  assert.ok(!managerCook.includes("company"));
  assert.ok(managerCook.includes("points"));
});

test("факты меню человека — только чек-листы: права из «Прав доступа» сняты (AC15)", () => {
  assert.deepEqual(personNavFacts(person({ role: "manager" })), { checklists: true });
  assert.deepEqual(personNavFacts(person({})), { checklists: false });
  // У заведующей ни один раздел не зависит от права из БД.
  assert.deepEqual(visibleKeys(presetSections("head_chef", null), "depends"), []);
});

test("набор человека: по должности или вручную", () => {
  assert.deepEqual(personPreset({ role: "manager", permissionPreset: null }), {
    effective: "admin",
    byPosition: "admin",
    manual: false,
    explicit: false,
  });
  assert.deepEqual(personPreset({ role: "cook", permissionPreset: "control_group" }), {
    effective: "control_group",
    byPosition: "cook",
    manual: true,
    explicit: true,
  });
  // Мусор в базе — как «по должности».
  assert.equal(personPreset({ role: "cook", permissionPreset: "boss" }).manual, false);
  // «По должности» — из рубрики должности: явная «Сотрудник» на должности
  // руководства (роль в базе — повар) по должности дала бы «Заведующего»:
  // «Администратора» выдают явно (ревью 2026-12-18). Руководителю на ней —
  // «Администратор».
  assert.deepEqual(personPreset({ role: "cook", permissionPreset: "cook", positionCategoryKey: "management" }), {
    effective: "cook",
    byPosition: "head_chef",
    manual: true,
    explicit: true,
  });
  assert.equal(personPreset({ role: "manager", permissionPreset: null, positionCategoryKey: "management" }).byPosition, "admin");
  // Руководитель на рядовой должности без «Роли» (старые данные, владелец
  // аккаунта) — «Администратор» не «по должности»: должность дала бы
  // «Сотрудника» (ревью 2026-12-18). Не закреплён: закрепить можно, выбрав
  // роль в окне.
  assert.deepEqual(personPreset({ role: "manager", permissionPreset: null, positionCategoryKey: "staff" }), {
    effective: "admin",
    byPosition: "cook",
    manual: true,
    explicit: false,
  });
});

test("кто получает набор: должности по роли и число людей вручную", () => {
  const holders = presetHolders([
    { role: "manager", permissionPreset: null, positionName: "Управляющий" },
    { role: "technologist", permissionPreset: null, positionName: "Шеф-повар" },
    { role: "cook", permissionPreset: null, positionName: "Повар" },
    { role: "cook", permissionPreset: null, positionName: "Повар" },
    { role: "cook", permissionPreset: "control_group", positionName: "Су-шеф" },
    { role: "cook", permissionPreset: null, positionName: null },
  ]);
  assert.deepEqual(holders.admin, { positions: ["Управляющий"], total: 1, manual: 0 });
  assert.deepEqual(holders.head_chef, { positions: ["Шеф-повар"], total: 1, manual: 0 });
  assert.deepEqual(holders.cook, { positions: ["Повар"], total: 3, manual: 0 });
  assert.deepEqual(holders.control_group, { positions: [], total: 1, manual: 1 });
  assert.deepEqual(holders.cashier, { positions: [], total: 0, manual: 0 });
});

test("руководитель на рядовой должности — «Администратор» вручную, а не «по должности: Повар»", () => {
  const holders = presetHolders([
    { role: "manager", permissionPreset: null, positionName: "Повар", positionCategoryKey: "staff" },
    { role: "manager", permissionPreset: null, positionName: "Управляющий", positionCategoryKey: "management" },
  ]);
  assert.deepEqual(holders.admin, { positions: ["Управляющий"], total: 2, manual: 1 });
});

test("наблюдатель: видит разделы роли или свои — и только их", () => {
  const order = (keys: string[]) => NAV_SECTIONS.map((section) => section.key).filter((key) => keys.includes(key));
  const role = presetSections("observer", null, ["journals", "staff"]);
  assert.deepEqual(visibleKeys(role), order(["journals", "staff"]));
  assert.deepEqual(visibleKeys(role, "depends"), []);
  assert.deepEqual(
    personSections(person({ permissionPreset: "observer", observerSections: ["monitoring", "journals"] }), null),
    order(["monitoring", "journals"]),
  );
});
