import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, ppkChecklistCsv, ppkChecklistFileName } from "./checklist-csv";

const header = { number: "Номер", section: "Раздел", title: "Пункт", status: "Статус", revision: "Редакция" };

test("csvCell: простой текст — как есть", () => {
  assert.equal(csvCell("Сведения об организации"), "Сведения об организации");
  assert.equal(csvCell(""), "");
});

test("csvCell: разделитель, кавычки и переводы строк — в кавычках, кавычки удваиваются (RFC 4180)", () => {
  assert.equal(csvCell("Мойка; дезинфекция"), '"Мойка; дезинфекция"');
  assert.equal(csvCell('Приказ «О группе» "ХАССП"'), '"Приказ «О группе» ""ХАССП"""');
  assert.equal(csvCell("строка\nвторая"), '"строка\nвторая"');
  assert.equal(csvCell("строка\r\nвторая"), '"строка\r\nвторая"');
});

test("csvCell: ячейка, похожая на формулу, экранируется апострофом", () => {
  assert.equal(csvCell("=HYPERLINK(\"http://x\")"), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(csvCell("+7 999"), "'+7 999");
  assert.equal(csvCell("-1"), "'-1");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("\tтаб"), "'\tтаб");
  assert.equal(csvCell("\rcr"), `"'\rcr"`);
  // Знак не в начале — обычный текст.
  assert.equal(csvCell("Температура -18 °C"), "Температура -18 °C");
});

test("ppkChecklistCsv: BOM, «;», CRLF, строка заголовков и строки пунктов", () => {
  const csv = ppkChecklistCsv(header, [
    { number: "1.1", section: "1. Общие сведения", title: "Сведения об организации", status: "Заполнен", revision: "" },
    { number: "Приложение №2", section: "Приложения", title: "«Нормы»", status: "Не заполнен", revision: "ППК 003" },
  ]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).split("\r\n");
  assert.deepEqual(lines, [
    "Номер;Раздел;Пункт;Статус;Редакция",
    // Номер вида «1.1» — текстом, иначе Excel превратит его в дату.
    '"=""1.1""";1. Общие сведения;Сведения об организации;Заполнен;',
    "Приложение №2;Приложения;«Нормы»;Не заполнен;ППК 003",
    "",
  ]);
});

test("ppkChecklistCsv: своё название с формулой не становится формулой", () => {
  const csv = ppkChecklistCsv(header, [
    { number: "1.5", section: "1. Общие", title: "=cmd|' /C calc'!A0", status: "Не заполнен", revision: "" },
  ]);
  const row = csv.slice(1).split("\r\n")[1];
  assert.equal(row, `"=""1.5""";1. Общие;'=cmd|' /C calc'!A0;Не заполнен;`);
});

test("ppkChecklistCsv: без строк — только заголовки", () => {
  assert.equal(ppkChecklistCsv(header, []), "﻿Номер;Раздел;Пункт;Статус;Редакция\r\n");
});

test("ppkChecklistFileName: дата по местному времени", () => {
  assert.equal(ppkChecklistFileName(new Date(2026, 11, 5, 23, 59)), "ppk-items-2026-12-05.csv");
  assert.equal(ppkChecklistFileName(new Date(2027, 0, 9, 0, 1)), "ppk-items-2027-01-09.csv");
});
