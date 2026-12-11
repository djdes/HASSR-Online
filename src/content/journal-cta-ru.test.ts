import { test } from "node:test";
import assert from "node:assert/strict";

import { journalCtaRu } from "./journal-cta-ru";

test("призывы страницы журнала: название журнала в каждой фразе, дни склоняются", () => {
  const cta = journalCtaRu("Бракеражный журнал", 14);
  for (const [key, text] of Object.entries(cta)) {
    assert.ok(text.includes("«Бракеражный журнал»"), key);
    assert.doesNotMatch(text, /бланк/i, key);
  }
  assert.ok(cta.freeDescription.startsWith("14 дней — "));
  assert.ok(journalCtaRu("x", 21).freeDescription.startsWith("21 день — "));
  assert.ok(journalCtaRu("x", 3).freeDescription.startsWith("3 дня — "));
  assert.ok(journalCtaRu("x", 12).freeDescription.startsWith("12 дней — "));
  const other = journalCtaRu("Журнал уборки", 14);
  assert.notEqual(cta.finalBody, other.finalBody);
});
