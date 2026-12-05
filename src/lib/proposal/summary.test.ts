import assert from "node:assert/strict";
import test from "node:test";

import { buildProposalContent } from "./content";
import { formatProposalRub } from "./price";
import { sampleProposalContext } from "./sample";
import { proposalSummary } from "./summary";
import type { ProposalVars } from "./types";

/*
 * Главное о КП одной сводкой (2026-12-05): тариф, цена, пробный период и срок
 * цен — для письма с КП и для превью ссылки в мессенджерах. Цены — те же, что
 * в листе: прайс за год со скидками или индивидуальные цены сети.
 */

const CTX = sampleProposalContext({ now: new Date("2026-12-05T12:00:00+03:00") });
const contentOf = (vars: Partial<ProposalVars>) => buildProposalContent({ sphere: "restaurant", ...vars } as ProposalVars, CTX);

test("обычные цены: тариф, цена за точку в месяц при оплате за год, пробный период", () => {
  const content = contentOf({ plan: "premium" });
  const summary = proposalSummary(content, null);
  assert.equal(summary.planName, content.design.planName);
  assert.equal(summary.price, `${content.design.price.year.monthly} в месяц за точку при оплате за год`);
  assert.equal(summary.trial, "14 дней — бесплатно и без карты");
  assert.equal(summary.validUntil, null);
});

test("индивидуальные цены: от меньшей до большей за объект; одна цена — без «от»", () => {
  const individual = { cycle: "year" as const, tiers: [{ from: 1, priceRub: 1990 }, { from: 50, priceRub: 1490 }], objects: null };
  const summary = proposalSummary(contentOf({ individual }), individual);
  assert.equal(summary.price, `от ${formatProposalRub(1490)} до ${formatProposalRub(1990)} за объект в месяц при оплате за год`);
  const single = { cycle: "month" as const, tiers: [{ from: 1, priceRub: 1290 }], objects: null };
  assert.equal(proposalSummary(contentOf({ individual: single }), single).price, `${formatProposalRub(1290)} за объект в месяц при оплате помесячно`);
});

test("срок цен — из листа", () => {
  const content = contentOf({ validUntil: "2026-12-31" });
  assert.ok(content.design.price.validUntil);
  assert.equal(proposalSummary(content, null).validUntil, content.design.price.validUntil);
});
