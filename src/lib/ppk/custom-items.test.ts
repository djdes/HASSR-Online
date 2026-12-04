import test from "node:test";
import assert from "node:assert/strict";

import {
  PPK_CUSTOM_TEXT_BLOCK,
  PPK_CUSTOM_TEXT_MAX,
  customItemFolder,
  customItemIdOfFolder,
  customItemTextInputSchema,
  customItemTextSingleton,
  parseCustomItemText,
} from "./custom-items";
import { isPpkFolder } from "./folders";
import { isPpkRecordBlock } from "./records";

/* Свои пункты ППК (spec `ppk-custom-items-2026-12-04`): где лежат текст и файлы. */

const C1 = "c-aaaaaaaaaaa1";

test("текст своего пункта — одиночная запись области вне общего API записей", () => {
  assert.equal(PPK_CUSTOM_TEXT_BLOCK, "custom-item-text");
  assert.equal(isPpkRecordBlock(PPK_CUSTOM_TEXT_BLOCK), false, "общий API записей блок не принимает");
  assert.equal(customItemTextSingleton(C1, null), `custom-item-text:${C1}`);
  assert.equal(customItemTextSingleton(C1, "b-7"), `custom-item-text:${C1}@b-7`);
});

test("папка файлов своего пункта: `item:<id>`; разбор — только верный id", () => {
  assert.equal(customItemFolder(C1), `item:${C1}`);
  assert.equal(customItemIdOfFolder(`item:${C1}`), C1);
  for (const folder of ["item:1-1", "item:c-BAD", "item:", "policy-scan", null, 5]) assert.equal(customItemIdOfFolder(folder), null, String(folder));
  assert.equal(isPpkFolder(`item:${C1}`), false, "в список папок разделов не входит");
});

test("ввод текста: обрезка пробелов, до 30 000 знаков", () => {
  assert.deepEqual(customItemTextInputSchema.parse({ text: "  Текст \n" }), { text: "Текст" });
  assert.deepEqual(customItemTextInputSchema.parse({ text: "" }), { text: "" });
  assert.equal(customItemTextInputSchema.safeParse({ text: "x".repeat(PPK_CUSTOM_TEXT_MAX) }).success, true);
  const long = customItemTextInputSchema.safeParse({ text: "x".repeat(PPK_CUSTOM_TEXT_MAX + 1) });
  assert.equal(long.success, false);
  assert.equal(long.error?.issues[0].message, "Текст пункта — не длиннее 30000 знаков");
  assert.equal(customItemTextInputSchema.safeParse({}).success, false);
});

test("запись текста: битая — null", () => {
  assert.deepEqual(parseCustomItemText({ item: C1, text: "Текст" }), { item: C1, text: "Текст" });
  for (const bad of [null, "x", [], { item: "1-1", text: "x" }, { item: C1 }, { item: C1, text: 5 }]) assert.equal(parseCustomItemText(bad), null);
});
