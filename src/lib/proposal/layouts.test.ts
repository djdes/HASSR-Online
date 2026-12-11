import assert from "node:assert/strict";
import test from "node:test";

import { PROPOSAL_LAYOUTS, isProposalLayout } from "./layouts";
import { normalizeProposalVars } from "./vars";

/*
 * Вариант листа КП (2026-12-05): «Подробно» (как раньше), «Коротко»,
 * «Вопросы и ответы», «Письмо». В переменных хранится только выбранный
 * не по умолчанию — старые вызовы и сохранённые ссылки получают прежний объект.
 */

test("seven layouts in the order of the dropdown", () => {
  assert.deepEqual([...PROPOSAL_LAYOUTS], ["detailed", "short", "faq", "letter", "full", "brief", "cold", "email", "full2"]);
});

test("isProposalLayout accepts only the layout names", () => {
  for (const layout of PROPOSAL_LAYOUTS) assert.equal(isProposalLayout(layout), true, layout);
  for (const value of ["x", "Short", "", null, undefined, 3, {}]) assert.equal(isProposalLayout(value), false, String(value));
});

test("normalized vars keep a non-default layout and drop the default and garbage", () => {
  for (const layout of ["short", "faq", "letter", "full", "brief", "cold", "email", "full2"] as const) {
    assert.equal(normalizeProposalVars({ sphere: "cafe", layout }).layout, layout);
  }
  for (const layout of ["detailed", "bogus", null, undefined]) {
    const vars = normalizeProposalVars({ sphere: "cafe", layout: layout as never });
    assert.equal("layout" in vars, false, `layout ${String(layout)} must be dropped`);
  }
});
