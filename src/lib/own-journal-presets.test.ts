import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { allChecklistQuestions, checklistDefinitionSchema } from "./custom-checklists";
import { isJournalDefinition, journalNorm, quickActionOn } from "./own-journals";
import { OWN_JOURNAL_PRESETS, OWN_JOURNAL_PRESET_WORDS, ownJournalPreset } from "./own-journal-presets";

function counter() {
  let n = 0;
  return () => `id-${(n += 1)}`;
}

describe("готовые журналы мастера", () => {
  it("каждый — корректная структура журнала с уникальными идентификаторами", () => {
    for (const key of OWN_JOURNAL_PRESETS) {
      const preset = ownJournalPreset(key, counter(), (name) => `${key}.${name}`);
      const parsed = checklistDefinitionSchema.safeParse(preset.definition);
      assert.ok(parsed.success, `${key}: ${parsed.success ? "" : parsed.error.issues[0]?.message}`);
      assert.ok(isJournalDefinition(preset.definition));
      const questions = allChecklistQuestions(preset.definition);
      assert.ok(questions.length >= 3, key);
      assert.equal(new Set(questions.map((question) => question.id)).size, questions.length);
      assert.ok(questions.every((question) => question.title.startsWith(`${key}.`)));
      assert.equal(preset.title, `${key}.title`);
      assert.equal(preset.frequency, `${key}.frequency`);
    }
  });

  it("холодильники — строками, норма +2…+6 °C и комментарий вне нормы", () => {
    const preset = ownJournalPreset("fridge", counter(), (name) => name);
    assert.equal(preset.form, "rows");
    const temperature = allChecklistQuestions(preset.definition).find((question) => question.type === "number");
    assert.ok(temperature);
    assert.deepEqual(journalNorm(temperature), { from: 2, to: 6 });
    assert.equal(temperature.unit, "°C");
    assert.ok(quickActionOn(temperature, "comment"));
  });

  it("уборка — по дням, приёмка — строками с решением «возврат» как нарушением", () => {
    assert.equal(ownJournalPreset("cleaning", counter(), (name) => name).form, "days");
    const receiving = ownJournalPreset("receiving", counter(), (name) => name);
    assert.equal(receiving.form, "rows");
    const decision = allChecklistQuestions(receiving.definition).find((question) => question.type === "choice");
    assert.deepEqual(
      decision?.options.map((option) => [option.value, option.violation === true]),
      [
        ["accepted", false],
        ["returned", true],
      ],
    );
  });

  it("слова каждого журнала есть в трёх словарях", () => {
    for (const locale of ["ru", "en", "uz"]) {
      const messages = JSON.parse(readFileSync(new URL(`../i18n/messages/${locale}.json`, import.meta.url), "utf8")) as {
        ownJournals: { presets: Record<string, Record<string, string>> };
      };
      for (const key of OWN_JOURNAL_PRESETS) {
        const words = messages.ownJournals.presets[key];
        for (const name of ["name", "hint", "title", "frequency", "section", ...OWN_JOURNAL_PRESET_WORDS[key]]) {
          assert.ok(typeof words?.[name] === "string" && words[name].trim(), `${locale}: ownJournals.presets.${key}.${name}`);
        }
      }
    }
  });
});
