import assert from "node:assert/strict";
import test from "node:test";

import { parseAttendances } from "@/lib/supply/iiko";
import { iikoAttendanceToTimesheet } from "@/lib/supply/iiko-attendance";
import { parseAttendanceGrid, parseTimesheetGrid } from "@/lib/timesheet-import";

/** Как выгрузка «Явки» iiko: даты — числа Excel и Date, строка на явку. */
const HEADER = ["Дата (начало)", "Сотрудник", "Код сотрудника", "Должность (роль)", "Подразделение", "Приход", "Уход", "Длительность, ч", "Тип явки", "Комментарий"];

test("явки: строка на явку → человек с днями и часами, покрытые дни 13–15", () => {
  const grid: unknown[][] = [
    HEADER,
    [46369, "Черкашенко Светлана", "101280", "Посудомойка", "МОНТАНА", 46369.3194, 46369.8514, 12.77, "Р — Отработано", ""],
    [new Date(Date.UTC(2026, 11, 14)), "Черкашенко Светлана", "101280", "Посудомойка", "МОНТАНА", null, null, 12.85, "Р — Отработано", ""],
    ["15.12.2026", "Попов Даниил", "101379", "Повар", "МОНТАНА", "15.12.2026 07:50", "15.12.2026 16:39", null, "Р — Отработано", ""],
    // Две явки за день у одного человека — часы складываются.
    ["15.12.2026", "Попов Даниил", "101379", "Повар", "МОНТАНА", null, null, 1.5, "Р — Отработано", ""],
    // Открытая явка без часов — работал, часов нет.
    [46371, "Шакиров Ростислав", "1", "Управляющий", "(ОТД.) АУП", 46371.37, null, null, "не указан", "уход не отмечен"],
    // Выходной — не смена, но день покрыт.
    [46371, "Горохова Елена", "101353", "Посудомойка", "МОНТАНА", null, null, null, "В — Выходной", ""],
  ];
  const parsed = parseAttendanceGrid("Явки", grid);
  assert.ok(parsed);
  assert.equal(parsed.months.length, 1);
  const [month] = parsed.months;
  assert.deepEqual([month.year, month.month, month.fromDay, month.toDay, month.monthSource], [2026, 12, 13, 15, "dates"]);
  assert.deepEqual(
    month.rows.map((row) => [row.name, row.subdivision, row.position, row.days]),
    [
      ["Черкашенко Светлана", "МОНТАНА", "Посудомойка", { "13": 12.77, "14": 12.85 }],
      ["Попов Даниил", "МОНТАНА", "Повар", { "15": 10.32 }],
      ["Шакиров Ростислав", "(ОТД.) АУП", "Управляющий", { "15": null }],
    ],
  );
});

test("табель-сетка не принимается за явки, и наоборот", () => {
  assert.equal(parseAttendanceGrid("11.26", [["№", "ФИО", "Должность", 1, 2, 3]]), null);
  assert.equal(parseTimesheetGrid("Явки", [HEADER]).month, null);
});

test("явки iiko: имена, должности, подразделения; покрыт весь запрошенный период", () => {
  const attendances = parseAttendances(`<?xml version="1.0" encoding="UTF-8"?>
<attendances>
  <attendance><id>a1</id><employeeId>e1</employeeId><roleId>r1</roleId><departmentId>d1</departmentId>
    <dateFrom>2026-12-13T07:40:00+03:00</dateFrom><dateTo>2026-12-13T20:25:00+03:00</dateTo></attendance>
  <attendance><id>a2</id><employeeId>e2</employeeId><roleId>r1</roleId><departmentId>d1</departmentId>
    <dateFrom>2026-12-14T08:00:00</dateFrom></attendance>
  <attendance><id>a3</id><employeeId>unknown</employeeId><dateFrom>2026-12-14T08:00:00</dateFrom></attendance>
</attendances>`);
  assert.equal(attendances.length, 3);
  const parsed = iikoAttendanceToTimesheet({
    attendances: [
      ...attendances,
      { ...attendances[0], dateFrom: "2026-11-30T12:00:00" },
      { ...attendances[0], dateFrom: "2026-12-16T00:01:00+03:00" },
    ],
    employees: [
      { id: "e1", name: "Шабанова Екатерина", mainRoleId: "r1", mainRoleCode: null, phone: null, hireDate: null, deleted: false, notStaff: false },
      { id: "e2", name: "Шубин Никита", mainRoleId: "r1", mainRoleCode: null, phone: null, hireDate: null, deleted: false, notStaff: false },
    ],
    roles: [{ id: "r1", code: "COOK", name: "Повар", deleted: false }],
    departments: [{ id: "d1", name: "МОНТАНА", parentId: null }],
    from: "2026-12-13",
    to: "2026-12-15",
  });
  assert.equal(parsed.months.length, 1);
  const [month] = parsed.months;
  assert.deepEqual([month.fromDay, month.toDay], [13, 15]);
  assert.deepEqual(
    month.rows.map((row) => [row.name, row.subdivision, row.position, row.days]),
    [
      ["Шабанова Екатерина", "МОНТАНА", "Повар", { "13": 12.75 }],
      ["Шубин Никита", "МОНТАНА", "Повар", { "14": null }],
    ],
  );
});
