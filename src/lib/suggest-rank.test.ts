import assert from "node:assert/strict";
import test from "node:test";

import { rankSuggestions, suggestSearchKey } from "@/lib/suggest-rank";

const OPTIONS = [
  "Коричневый шоколад смесевой R240",
  "корица",
  "крахмал Alimentamyl 3002 E1404",
  "крахмал EUROSTARCH G100",
  "Крахмал EXP-Pulpiz",
  "Мука пшеничная",
  "Сахар-песок",
  "Пудра сахарная",
  "Свёкла",
];

test("ключ поиска: регистр, ё/е и лишние пробелы не важны", () => {
  assert.equal(suggestSearchKey("  СвЁкла   столовая "), "свекла столовая");
});

test("пустой запрос — все варианты в исходном порядке", () => {
  assert.deepEqual(rankSuggestions(OPTIONS, "").visible, OPTIONS);
  assert.equal(rankSuggestions(OPTIONS, "   ").hidden, 0);
});

test("сначала начало строки, потом начало слова, потом вхождение", () => {
  const ranked = rankSuggestions(OPTIONS, "сах").visible;
  // «Сахар-песок» начинается с запроса, «Пудра сахарная» — со слова.
  assert.deepEqual(ranked, ["Сахар-песок", "Пудра сахарная"]);
  assert.deepEqual(rankSuggestions(OPTIONS, "кра").visible, [
    "крахмал Alimentamyl 3002 E1404",
    "крахмал EUROSTARCH G100",
    "Крахмал EXP-Pulpiz",
  ]);
  // «рица» — только вхождение внутри слова.
  assert.deepEqual(rankSuggestions(OPTIONS, "рица").visible, ["корица"]);
  // Латиница и цифры внутри названия ищутся с начала слова.
  assert.deepEqual(rankSuggestions(OPTIONS, "g10").visible, ["крахмал EUROSTARCH G100"]);
  assert.deepEqual(rankSuggestions(OPTIONS, "pulp").visible, ["Крахмал EXP-Pulpiz"]);
});

test("«е» находит «ё»", () => {
  assert.deepEqual(rankSuggestions(OPTIONS, "свек").visible, ["Свёкла"]);
});

test("видимых не больше лимита, остальное — счётчиком", () => {
  const many = Array.from({ length: 120 }, (_, index) => `Позиция ${index + 1}`);
  const ranked = rankSuggestions(many, "поз", 50);
  assert.equal(ranked.visible.length, 50);
  assert.equal(ranked.hidden, 70);
  assert.equal(rankSuggestions(many, "", 50).hidden, 70);
  assert.deepEqual(rankSuggestions(many, "нет такого"), { visible: [], hidden: 0 });
});
