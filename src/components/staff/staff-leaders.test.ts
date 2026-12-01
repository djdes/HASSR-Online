import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * Руководители в списке сотрудников (2026-12-01, владелец: «как изменить
 * единственного руководителя? … В списке всех нету руководителей»). Правила —
 * в чистых функциях (`staff-roster-layout`, `staff-position-change`,
 * `staff-page-intent`, у каждой свой тест); здесь — что страница и окна
 * пользуются ими, а не своей копией.
 */

const read = (file: string) => readFileSync(file, "utf8");
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, from);
  const end = source.indexOf(to, start);
  assert.ok(end > start, to);
  return source.slice(start, end);
};

test("список раскладывается общей функцией: человек без должности — в группе «Без должности» рубрики (AC1)", () => {
  const client = read("src/components/staff/staff-page-client.tsx");
  assert.match(client, /groupStaffByPosition\(props\.employees, props\.positions\)/);
  const column = client.slice(client.indexOf("function CategoryColumn("));
  assert.match(column, /t\("noPositionGroup"\)/);
  assert.match(column, /t\("noPositionHint"\)/);
  // Те же строки, что у должностей: галочка, место, «Изменить», Telegram.
  assert.match(column, /props\.unpositioned\.map\(renderEmployee\)/);
  assert.match(column, /employees\.map\(renderEmployee\)/);
  // Счётчик рубрики считает и людей без должности.
  assert.match(column, /\+ props\.unpositioned\.length/);
});

test("окно «Редактировать» меняет должность и предупреждает о правах руководителя (AC2)", () => {
  const dialogs = read("src/components/staff/staff-dialogs.tsx");
  const edit = between(dialogs, "export function StaffEditEmployeeDialog(", "export function StaffTelegramInviteDialog(");
  assert.match(edit, /patch\.jobPositionId = /);
  // «+ Новая должность…» заводит должность в справочнике, существующую берёт.
  assert.match(edit, /fetch\("\/api\/positions"/);
  assert.match(edit, /t\("editEmployee\.becomesManager"\)/);
  assert.match(edit, /t\("editEmployee\.losesManager"\)/);
  const client = read("src/components/staff/staff-page-client.tsx");
  const host = between(client, "<StaffEditEmployeeDialog", "/>");
  assert.match(host, /positions=\{props\.positions\}/);
});

test("отказ сервера в окне правки — понятным текстом на языке пользователя (AC4)", () => {
  const client = read("src/components/staff/staff-page-client.tsx");
  const save = between(client, "async function saveEmployeeEdit(", "async function openTelegramInvite(");
  assert.match(save, /staffApiErrorKey\(data\?\.error\)/);
  for (const key of ["cannotLeaveManagement", "accountOwnerStaysManager"]) {
    assert.match(client, new RegExp(`case "${key}": return tApi\\("${key}"\\);`));
  }
});

test("страница сотрудников открывает окна по адресу: ?add=leader и ?edit= (AC5, AC6)", () => {
  const page = read("src/app/(dashboard)/settings/users/page.tsx");
  assert.match(page, /resolveStaffAddIntent\(one\(query\.add\), staffBuildings\)/);
  // Человек офиса открывается, даже если шапка стоит на объекте: ищем до фильтра места.
  assert.match(page, /resolveStaffEditTarget\(one\(query\.edit\), employees\)/);
  const client = read("src/components/staff/staff-page-client.tsx");
  assert.match(client, /url\.searchParams\.delete\("edit"\)/);
  assert.match(client, /url\.searchParams\.delete\("add"\)/);
});
