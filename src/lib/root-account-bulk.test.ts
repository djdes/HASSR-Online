import assert from "node:assert/strict";
import { test } from "node:test";

import { BULK_MAX_ROWS, bulkTemplateCsv, csvCell, parseBulkSheet, parseCsv } from "@/lib/root-account-bulk";

test("parseBulkSheet: columns by header, any order, row errors", () => {
  const table = [
    ["Почта", "Организация", "Руководитель", "ИНН", "Сферы", "Пароль"],
    ["A@Example.ru", "ООО «Альфа»", "Иванов Иван", "7707083893", "Кафе, школа", ""],
    ["bad-mail", "Б", "Петров", "1234567890", "космос", "123"],
    ["a@example.ru", "ООО «Дубль»", "Сидоров Сидор", "", "", ""],
    ["", "", "", "", "", ""],
  ];
  const parsed = parseBulkSheet(table);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.rows.length, 3);
  const [first, second, third] = parsed.rows;
  assert.equal(first.email, "a@example.ru");
  assert.deepEqual(first.spheres, ["cafe", "education"]);
  assert.deepEqual(first.errors, []);
  assert.equal(first.line, 2);
  assert.deepEqual(second.errors.sort(), ["email", "inn", "organizationName", "password", "spheres"].sort());
  assert.deepEqual(third.errors, ["duplicateEmail"]);
});

test("parseBulkSheet: missing required columns, empty and too many", () => {
  assert.deepEqual(parseBulkSheet([["Организация", "Почта"]]), { ok: false, error: "missingColumns", missing: ["ownerName"] });
  assert.deepEqual(parseBulkSheet([["Организация", "Почта", "Руководитель"]]), { ok: false, error: "empty" });
  const many = [["Организация", "Почта", "Руководитель"], ...Array.from({ length: BULK_MAX_ROWS + 1 }, (_, i) => [`Орг ${i}`, `o${i}@x.ru`, "Имя Фамилия"])];
  assert.deepEqual(parseBulkSheet(many), { ok: false, error: "tooMany" });
});

test("parseBulkSheet: English headers and Excel rich text cells", () => {
  const parsed = parseBulkSheet([
    ["Company", "Email", "Owner"],
    [{ richText: [{ text: "ООО " }, { text: "Гамма" }] }, { text: "g@x.ru", hyperlink: "mailto:g@x.ru" }, "Гамма Г"],
  ]);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.rows[0].organizationName, "ООО Гамма");
  assert.equal(parsed.rows[0].email, "g@x.ru");
});

test("parseCsv: semicolon, quotes, BOM; template round-trips", () => {
  assert.deepEqual(parseCsv('﻿a;b\n"x;y";"he said ""hi"""\r\n'), [["a", "b"], ["x;y", 'he said "hi"']]);
  assert.deepEqual(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]]);
  const parsed = parseBulkSheet(parseCsv(bulkTemplateCsv()));
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.rows[0].errors, []);
});

test("csvCell: quotes and formula guard", () => {
  assert.equal(csvCell("a;b"), '"a;b"');
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("plain"), "plain");
});
