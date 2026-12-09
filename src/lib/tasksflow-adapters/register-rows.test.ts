import assert from "node:assert/strict";
import { test } from "node:test";

import { journalFillHints } from "@/lib/journal-fill-hints";
import { getRegisterJournal } from "@/lib/register-journals";
import { parseRegisterFields } from "@/lib/register-document";
import { registerRowValues } from "./register-rows";
import { rowKeyForTaskSubmission } from "./row-key";

const batchFields = parseRegisterFields(getRegisterJournal("batch_release")!.fields);

test("строка реестра из QR: значения формы, числа — текстом", () => {
  // Ранкон, 2026-12-09: третья партия Курбановой.
  const row = registerRowValues(
    batchFields,
    { date: "2026-12-09", product: "Начинка малина 20", batch: "1", quantity: 450, checks: "Норм", decision: "Допущено", responsible: "" },
    { todayKey: "2026-12-09", employeeName: "Курбанова Тахмина Абдурасуловна" },
  );
  assert.equal(row.product, "Начинка малина 20");
  assert.equal(row.quantity, "450");
  assert.equal(row.responsible, "Курбанова Тахмина Абдурасуловна", "пустой ответственный — кто отправил");
  assert.deepEqual(Object.keys(row).sort(), batchFields.map((field) => field.key).sort());
});

test("пустая дата строки — день отправки", () => {
  const row = registerRowValues(batchFields, { product: "Начинка абрикос 20" }, { todayKey: "2026-12-09", employeeName: "Иванов" });
  assert.equal(row.date, "2026-12-09");
});

test("реестры и «Мониторинг ККТ» по QR — новая строка на каждую отправку", () => {
  assert.equal(journalFillHints("batch_release").append, true);
  assert.equal(journalFillHints("daily_samples").append, true);
  assert.equal(journalFillHints("ccp_monitoring").append, true);
  assert.equal(journalFillHints("hygiene").append, undefined);
  assert.match(rowKeyForTaskSubmission("batch_release", "employee-u1", 5), /^employee-u1#tf-5$/);
});
