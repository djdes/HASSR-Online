import assert from "node:assert/strict";
import test from "node:test";

import { JOURNAL_INFO } from "@/content/journal-info";
import { JOURNAL_FAQ_UNIQUE_CODES, journalFaqUnique } from "./index";

/** Аудит 2026-12-10, п. 9: ответы FAQ журнала — свои у каждого журнала. */

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 50);
}

test("у каждого журнала каталога — свои ответы FAQ", () => {
  const missing = Object.keys(JOURNAL_INFO).filter((code) => !journalFaqUnique(code));
  assert.deepEqual(missing, []);
  const unknown = JOURNAL_FAQ_UNIQUE_CODES.filter((code) => !Object.hasOwn(JOURNAL_INFO, code));
  assert.deepEqual(unknown, []);
});

test("ответы не пустые и не простыни", () => {
  for (const code of JOURNAL_FAQ_UNIQUE_CODES) {
    const item = journalFaqUnique(code)!;
    for (const [key, value] of Object.entries(item)) {
      assert.ok(value.length >= 60 && value.length <= 600, `${code}.${key}: ${value.length} знаков`);
    }
  }
});

test("ни одно длинное предложение не повторяется между журналами или внутри журнала", () => {
  const owner = new Map<string, string>();
  const problems: string[] = [];
  for (const code of JOURNAL_FAQ_UNIQUE_CODES) {
    for (const [key, value] of Object.entries(journalFaqUnique(code)!)) {
      for (const sentence of sentences(value)) {
        const other = owner.get(sentence);
        if (other) problems.push(`${code}.${key} = ${other}: «${sentence}»`);
        else owner.set(sentence, `${code}.${key}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});
