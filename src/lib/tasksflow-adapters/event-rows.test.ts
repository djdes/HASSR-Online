import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { freeEventDate, isSameEvent, mergeChecklistProcedures } from "./event-rows";

/**
 * Событийные журналы TasksFlow, 2026-11-26: строка «сотрудник × день»
 * перезаписывалась. Вторая мойка того же мойщика заменяла первую и
 * сбрасывала контролёра, повторная запись дератизации сбрасывала «принял»,
 * поздняя отметка чек-листа уборки снимала процедуры, отмеченные раньше.
 */
const DAY = "2026-11-26";
const at = (time: string) => new Date(`${DAY}T${time}.000Z`);

test("первая запись дня — полночь, как раньше", () => {
  assert.deepEqual(freeEventDate(DAY, []), at("00:00:00"));
});

test("следующие записи дня — следующая свободная секунда того же дня", () => {
  assert.deepEqual(freeEventDate(DAY, [at("00:00:00")]), at("00:00:01"));
  assert.deepEqual(freeEventDate(DAY, [at("00:00:00"), at("00:00:01"), at("00:00:03")]), at("00:00:02"));
  // Строки сайта в другое время дня полночь не занимают.
  assert.deepEqual(freeEventDate(DAY, [at("08:00:00")]), at("00:00:00"));
  const next = freeEventDate(DAY, [at("00:00:00"), at("00:00:01")]);
  assert.equal(next.toISOString().slice(0, 10), DAY);
});

test("та же запись (повтор отправки) — по полям сотрудника, без отметок контролёра", () => {
  const keys = ["washTime", "equipmentName"] as const;
  assert.equal(isSameEvent({ washTime: "10:00", equipmentName: "Мясорубка", controllerName: "Петрова" }, { washTime: "10:00", equipmentName: "Мясорубка", controllerName: "" }, keys), true);
  assert.equal(isSameEvent({ washTime: "10:00", equipmentName: "Мясорубка" }, { washTime: "14:00", equipmentName: "Мясорубка" }, keys), false);
  assert.equal(isSameEvent({ rinseTemperature: null }, { rinseTemperature: "" }, ["rinseTemperature"]), true);
  assert.equal(isSameEvent(null, { washTime: "10:00" }, keys), false);
});

test("чек-лист: отметка объединяется с отмеченным раньше, ничего не снимается", () => {
  const previous = { procedures: { disinfection: ["08:00"], ventilation: ["08:00", "12:00"] }, responsibleUserId: "u1", note: "x" };
  const merged = mergeChecklistProcedures(previous, { disinfection: ["08:00", "12:00"], wet_cleaning: ["10:00"] }, "u1");
  assert.deepEqual(merged, {
    procedures: { disinfection: ["08:00", "12:00"], ventilation: ["08:00", "12:00"], wet_cleaning: ["10:00"] },
    responsibleUserId: "u1",
    note: "x",
  });
});

test("чек-лист: нового ничего — запись не нужна; первая отметка — как раньше", () => {
  const previous = { procedures: { disinfection: ["08:00", "12:00"] }, responsibleUserId: "u1" };
  assert.equal(mergeChecklistProcedures(previous, {}, "u1"), null);
  assert.equal(mergeChecklistProcedures(previous, { disinfection: ["12:00"] }, "u1"), null);
  assert.deepEqual(mergeChecklistProcedures(null, { ventilation: ["08:00"] }, "u1"), {
    procedures: { ventilation: ["08:00"] },
    responsibleUserId: "u1",
  });
  assert.deepEqual(mergeChecklistProcedures({ _autoSeeded: true }, {}, "u1"), { procedures: {}, responsibleUserId: "u1" });
});

test("мойка оборудования и дератизация добавляют строку, чек-лист — объединяет", () => {
  const read = (file: string) => readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
  for (const file of ["equipment-cleaning.ts", "pest-control.ts"]) {
    const source = read(file);
    assert.match(source, /appendEventEntry\(\{/, file);
    assert.doesNotMatch(source, /journalDocumentEntry\.upsert\(/, file);
  }
  assert.match(read("cleaning-ventilation-checklist.ts"), /mergeChecklistProcedures\(/);
});

test("чек-лист: ответственный строки, выбранный на сайте, остаётся", () => {
  const previous = { procedures: { disinfection: ["08:00"] }, responsibleUserId: "main-resp" };
  assert.deepEqual(mergeChecklistProcedures(previous, { ventilation: ["12:00"] }, "u1"), {
    procedures: { disinfection: ["08:00"], ventilation: ["12:00"] },
    responsibleUserId: "main-resp",
  });
  assert.equal((mergeChecklistProcedures({ procedures: {} }, { ventilation: ["12:00"] }, "u1") ?? {}).responsibleUserId, "u1");
});
