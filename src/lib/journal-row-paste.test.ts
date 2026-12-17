import assert from "node:assert/strict";
import test from "node:test";

import {
  isForeignEmployee,
  joinPasteTime,
  pasteIsoDay,
  pasteRecord,
  pasteText,
  pasteTextCells,
  splitPasteTime,
} from "@/lib/journal-row-paste";

test("буфер: объект — да, массив и мусор — нет; текст только из строк и чисел", () => {
  assert.deepEqual(pasteRecord({ a: 1 }), { a: 1 });
  assert.equal(pasteRecord([1]), null);
  assert.equal(pasteRecord("x"), null);
  assert.equal(pasteText("  мука "), "мука");
  assert.equal(pasteText(12.5), "12.5");
  assert.equal(pasteText({}), "");
  assert.equal(pasteText(Number.NaN), "");
});

test("свои колонки: пустые и не-строки выбрасываются", () => {
  assert.deepEqual(pasteTextCells({ "custom:a": " 1 ", "custom:b": "", "custom:c": { x: 1 } }), { "custom:a": "1" });
  assert.equal(pasteTextCells({ "custom:b": "" }), undefined);
  assert.equal(pasteTextCells(null), undefined);
});

test("чужой сотрудник — только если список сотрудников известен", () => {
  const roster = new Set(["u1"]);
  assert.equal(isForeignEmployee("u1", roster), false);
  assert.equal(isForeignEmployee("u2", roster), true);
  assert.equal(isForeignEmployee("", roster), false);
  assert.equal(isForeignEmployee("u2", new Set()), false);
});

test("время: «9:05» ↔ часы и минуты, неверное — пусто", () => {
  assert.deepEqual(splitPasteTime("9:05"), { hour: "09", minute: "05" });
  assert.deepEqual(splitPasteTime("24:00"), { hour: "", minute: "" });
  assert.deepEqual(splitPasteTime(""), { hour: "", minute: "" });
  assert.equal(joinPasteTime(9, 5), "09:05");
  assert.equal(joinPasteTime("14", "30"), "14:30");
  assert.equal(joinPasteTime(null, 5), "");
  assert.equal(joinPasteTime("", ""), "");
  assert.equal(joinPasteTime(25, 0), "");
});

test("дата из окна: только ISO-день", () => {
  assert.equal(pasteIsoDay(" 2026-12-17 "), "2026-12-17");
  assert.equal(pasteIsoDay("17.12.2026"), "");
});
