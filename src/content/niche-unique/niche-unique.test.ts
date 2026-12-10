import assert from "node:assert/strict";
import test from "node:test";

import { NICHES } from "@/content/niches";
import { JOURNAL_INFO } from "@/content/journal-info";
import { NICHE_UNIQUE_SLUGS, nicheUnique } from "./index";

/** Аудит 2026-12-10, п. 8: у каждой ниши свой текст, без общих предложений. */

function texts(slug: string): string[] {
  const u = nicheUnique(slug)!;
  return [
    u.day.heading, u.day.intro, ...u.day.steps.flatMap((s) => [s.title, s.text]),
    u.risks.heading, ...u.risks.items.flatMap((i) => [i.title, i.text]),
    u.inspection.heading, u.inspection.intro, ...u.inspection.items,
    u.example.heading, ...u.example.paragraphs,
    ...u.faq.flatMap((f) => [f.q, f.a]),
  ];
}

test("у каждой ниши — свой блок", () => {
  assert.deepEqual(Object.keys(NICHES).filter((slug) => !nicheUnique(slug)), []);
  assert.deepEqual(NICHE_UNIQUE_SLUGS.filter((slug) => !Object.hasOwn(NICHES, slug)), []);
});

test("объём и структура", () => {
  for (const slug of NICHE_UNIQUE_SLUGS) {
    const u = nicheUnique(slug)!;
    assert.ok(u.day.steps.length >= 4 && u.day.steps.length <= 7, `${slug}: шагов ${u.day.steps.length}`);
    assert.ok(u.risks.items.length >= 3 && u.risks.items.length <= 6, `${slug}: рисков ${u.risks.items.length}`);
    assert.ok(u.inspection.items.length >= 4 && u.inspection.items.length <= 8, `${slug}: пунктов проверки ${u.inspection.items.length}`);
    assert.ok(u.example.paragraphs.length >= 2, `${slug}: пример короткий`);
    assert.ok(u.faq.length >= 3 && u.faq.length <= 5, `${slug}: вопросов ${u.faq.length}`);
    const words = texts(slug).join(" ").split(/\s+/).length;
    assert.ok(words >= 550, `${slug}: ${words} слов`);
    for (const item of u.risks.items) {
      if (item.journal) assert.ok(Object.hasOwn(JOURNAL_INFO, item.journal), `${slug}: нет журнала ${item.journal}`);
    }
  }
});

test("предложения не повторяются между нишами", () => {
  const owner = new Map<string, string>();
  const problems: string[] = [];
  for (const slug of NICHE_UNIQUE_SLUGS) {
    for (const text of texts(slug)) {
      for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
        const key = sentence.trim().toLowerCase();
        if (key.length < 50) continue;
        const other = owner.get(key);
        if (other && other !== slug) problems.push(`${slug} и ${other}: «${sentence}»`);
        owner.set(key, slug);
      }
    }
  }
  assert.deepEqual(problems, []);
});
