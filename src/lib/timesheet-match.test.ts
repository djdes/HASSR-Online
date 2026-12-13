import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStaffIndex,
  matchStaffName,
  personKey,
  resolveRowBuildingId,
  subdivisionKey,
  suggestBuildingForSubdivision,
  type TimesheetBuilding,
  type TimesheetStaff,
} from "@/lib/timesheet-match";

/* Загрузка табеля (2026-12-13): люди табеля → сотрудники, подразделения → объекты. */

const STAFF: TimesheetStaff[] = [
  { id: "u-adr", name: "Адриянов Артур" },
  { id: "u-prosk", name: "Проскуриков Денис" },
  { id: "u-shaf", name: "Шафиков Влад" },
  { id: "u-kam", name: "Печенкина Камила" },
  { id: "u-fed", name: "Фёдорова Анна Сергеевна" },
  { id: "u-ivan1", name: "Иванов Иван Петрович" },
  { id: "u-ivan2", name: "Иванов Иван Сергеевич" },
  { id: "u-semen", name: "Семёнов Олег" },
];
const INDEX = buildStaffIndex(STAFF);

test("точное совпадение: регистр, «ё», порядок слов, нет отчества", () => {
  assert.deepEqual(matchStaffName("СЕМЕНОВ олег", INDEX), { status: "exact", userId: "u-semen", candidateIds: ["u-semen"] });
  assert.equal(matchStaffName("Олег Семенов", INDEX).userId, "u-semen");
  const fed = matchStaffName("Федорова Анна", INDEX);
  assert.equal(fed.status, "exact");
  assert.equal(fed.userId, "u-fed");
});

test("два человека с тем же ФИО без отчества — не точное, а на подтверждение", () => {
  const result = matchStaffName("Иванов Иван", INDEX);
  assert.equal(result.status, "fuzzy");
  assert.deepEqual([...result.candidateIds].sort(), ["u-ivan1", "u-ivan2"]);
});

test("похожие: опечатка в букве, сокращённое имя, другой порядок", () => {
  for (const [name, id] of [
    ["Андриянов Артур", "u-adr"],
    ["Проскуряков Денис", "u-prosk"],
    ["Шафиков Владислав", "u-shaf"],
    ["Камилла Печенкина", "u-kam"],
  ] as const) {
    const result = matchStaffName(name, INDEX);
    assert.equal(result.status, "fuzzy", name);
    assert.equal(result.userId, id, name);
  }
});

test("не найден: чужой человек и пустое имя", () => {
  assert.deepEqual(matchStaffName("Сидоров Пётр", INDEX), { status: "none", userId: null, candidateIds: [] });
  assert.equal(matchStaffName("070857", INDEX).status, "none");
  // Оба слова с опечатками — слишком далеко для автоподбора.
  assert.equal(matchStaffName("Андриянов Артём", INDEX).status, "none");
});

test("ключ человека не зависит от порядка слов и цифр", () => {
  assert.equal(personKey("Багышова Рамзия070857"), personKey("рамзия БАГЫШОВА"));
  assert.equal(subdivisionKey("—"), "");
  assert.equal(subdivisionKey("БЛИННАЯ (Асыр)"), "блинная асыр");
});

const BUILDINGS: TimesheetBuilding[] = [
  { id: "b-office", name: "Офис", kind: "office" },
  { id: "b-kurum", name: 'Ресторан "Курум"', kind: "point" },
  { id: "b-volk", name: 'Бар "Волковский"', kind: "point" },
  { id: "b-asyr", name: 'Блинная "Асыр"', kind: "point" },
  { id: "b-vykat", name: "Блинная «Выкат»", kind: "point" },
  { id: "b-montana", name: "Montana", kind: "point" },
];

test("подразделение → объект по названию", () => {
  assert.equal(suggestBuildingForSubdivision("КУРУМ", BUILDINGS), "b-kurum");
  assert.equal(suggestBuildingForSubdivision("ВОЛКОВСКАЯ", BUILDINGS), "b-volk");
  assert.equal(suggestBuildingForSubdivision("БЛИННАЯ (Асыр)", BUILDINGS), "b-asyr");
  assert.equal(suggestBuildingForSubdivision("БЛИННАЯ (Выкат)", BUILDINGS), "b-vykat");
  assert.equal(suggestBuildingForSubdivision("МОНТАНА", BUILDINGS), "b-montana");
  // Обе блинные подходят — не угадываем.
  assert.equal(suggestBuildingForSubdivision("БЛИННАЯ", BUILDINGS), null);
  assert.equal(suggestBuildingForSubdivision("СТОЛОВАЯ", BUILDINGS), null);
  assert.equal(suggestBuildingForSubdivision("—", BUILDINGS), null);
  assert.equal(suggestBuildingForSubdivision(null, BUILDINGS), null);
});

test("объект строки: подразделение, иначе единственный объект человека (не офис)", () => {
  assert.equal(
    resolveRowBuildingId({ subdivisionBuildingId: "b-volk", user: { buildingIds: ["b-kurum"] }, buildings: BUILDINGS }),
    "b-volk",
  );
  assert.equal(
    resolveRowBuildingId({ subdivisionBuildingId: null, user: { buildingIds: ["b-office", "b-kurum"] }, buildings: BUILDINGS }),
    "b-kurum",
  );
  assert.equal(
    resolveRowBuildingId({ subdivisionBuildingId: null, user: { buildingIds: ["b-kurum", "b-volk"] }, buildings: BUILDINGS }),
    null,
  );
  assert.equal(resolveRowBuildingId({ subdivisionBuildingId: null, user: { buildingIds: [] }, buildings: BUILDINGS }), null);
  assert.equal(resolveRowBuildingId({ subdivisionBuildingId: null, user: null, buildings: BUILDINGS }), null);
  // Объект удалили — его id у человека не считается.
  assert.equal(
    resolveRowBuildingId({ subdivisionBuildingId: null, user: { buildingIds: ["b-gone"] }, buildings: BUILDINGS }),
    null,
  );
});
