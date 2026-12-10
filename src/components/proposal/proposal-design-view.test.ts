import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { phoneParts } from "@/lib/brand-docs/phone";
import { buildProposalContent } from "@/lib/proposal/content";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { PROPOSAL_WEB_LABELS } from "@/lib/proposal/link";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";

import { ProposalDesignView } from "./proposal-design-view";

/*
 * Веб-версия КП по ссылке из письма (2026-12-04): тот же лист, что в PDF, —
 * строки цен (обычная цена зачёркнута), сумма на сеть, срок цен, примечания,
 * «Что входит», порядок подключения, контакты, оговорка и «Скачать PDF».
 * Файл `.test.ts` (без JSX), чтобы его гонял и полный прогон `src/**\/*.test.ts`.
 */

const PDF = "/kp/c/abc123def456.sig/pdf?download=1";

/** Как React экранирует текст в разметке. */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function render(vars: ProposalVars) {
  const content = buildProposalContent(vars, sampleProposalContext());
  const html = renderToStaticMarkup(
    createElement(ProposalDesignView, { design: content.design, titleLead: content.titleLead, pdfHref: PDF }),
  );
  return { design: content.design, titleLead: content.titleLead, dateLabel: content.dateLabel, html };
}

function assertHas(html: string, text: string | null | undefined, what: string) {
  assert.ok(text, `${what}: empty in the design`);
  assert.ok(html.includes(esc(text)), `${what} not in the page: ${text}`);
}

test("КП с индивидуальными ценами: все строки, зачёркнутая цена, сумма на сеть, срок цен, «Что входит», шаги, оговорка и PDF", () => {
  const { design, titleLead, dateLabel, html } = render({
    sphere: "restaurant",
    plan: "premium",
    companyName: "ООО «БФС»",
    addressee: "Генеральному директору Ивановой Анне Сергеевне",
    greeting: "Уважаемая Анна Сергеевна!",
    individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
    validUntil: "2026-12-31",
  });
  const individual = design.price.individual!;
  assert.equal(individual.rows.length, 4);
  for (const label of individual.columns) assertHas(html, label, "column");
  for (const row of individual.rows) {
    assertHas(html, row.range, "range");
    assertHas(html, row.price, "price");
    assertHas(html, row.discount, "discount");
    assert.ok(row.base, "the list price is above every row of the owner's prices");
    assert.match(html, new RegExp(`class="[^"]*line-through[^"]*">${escapeRegExp(esc(row.base))}<`), `struck list price ${row.base}`);
  }
  assertHas(html, design.price.title, "price title");
  assertHas(html, design.price.network, "network line");
  assertHas(html, design.price.validUntil, "validity line");
  assertHas(html, design.price.note, "note");
  for (const extra of design.price.extras) {
    assertHas(html, extra.label, "extra label");
    assertHas(html, extra.price, "extra price");
  }
  assertHas(html, design.included!.title, "included title");
  for (const item of design.included!.items) assertHas(html, item, "included item");
  assert.ok(!html.includes(`>${esc(design.comparison.title)}<`), "no comparison table next to the Premium list");
  assertHas(html, design.steps.title, "steps title");
  for (const step of design.steps.items) {
    assertHas(html, step.title, "step title");
    assertHas(html, step.text, "step text");
  }
  assertHas(html, design.title, "title");
  assert.match(html, new RegExp(`<h1[^>]*>${escapeRegExp(esc(titleLead))}`), "the sheet's heading");
  assertHas(html, design.forLine, "for line");
  assertHas(html, design.addressee, "addressee");
  assertHas(html, design.greeting, "greeting");
  assertHas(html, design.lead[0], "lead");
  assertHas(html, design.lead[1], "lead, second part");
  assertHas(html, dateLabel, "date");
  assertHas(html, design.sender.displayName, "sender");
  assertHas(html, design.sender.position, "sender position");
  // Телефоны — оба, как на сайте: каждый своей ссылкой (2026-12-10).
  for (const phone of phoneParts(design.contact.phone ?? "")) assertHas(html, phone.display, "phone");
  assertHas(html, design.contact.email, "email");
  assertHas(html, design.disclaimer, "disclaimer");
  assert.ok(html.includes(`href="${esc(PDF)}"`), "download link");
  assertHas(html, PROPOSAL_WEB_LABELS.download, "download label");
  assert.ok(!html.includes(esc("В месяц при оплате за год")), "no list price row with individual prices");
});

test("обычное КП «Стандарт»: строки за месяц и за год, таблица «Что входит» с ценами прайса, без зачёркиваний", () => {
  const { design, html } = render({ sphere: "cafe" });
  assert.equal(design.price.individual, null);
  for (const label of design.price.columns) assertHas(html, label, "column");
  for (const row of [design.price.month, design.price.year]) {
    assertHas(html, row.label, "row label");
    assertHas(html, row.monthly, "monthly");
    assertHas(html, row.total, "total");
  }
  assertHas(html, design.price.year.saving, "saving");
  assertHas(html, design.comparison.title, "comparison title");
  for (const column of design.comparison.columns) assertHas(html, column, "comparison column");
  for (const row of design.comparison.rows) assertHas(html, row.label, "comparison row");
  const yes = design.comparison.rows.flatMap((row) => row.cells).filter((cell) => cell.kind === "yes").length;
  const no = design.comparison.rows.flatMap((row) => row.cells).filter((cell) => cell.kind === "no").length;
  assert.equal(html.split(`aria-label="${PROPOSAL_WEB_LABELS.yes}"`).length - 1, yes, "a check mark per «yes» cell");
  assert.equal(html.split(`aria-label="${PROPOSAL_WEB_LABELS.no}"`).length - 1, no, "a dash per «no» cell");
  for (const row of design.comparison.rows) {
    for (const cell of row.cells) if (cell.kind === "text") assertHas(html, cell.text, "comparison text cell");
  }
  assertHas(html, design.comparison.priceRow!.label, "list price row");
  for (const value of design.comparison.priceRow!.values) assertHas(html, value, "list price");
  assertHas(html, "Сотрудников на одну точку", "the regular KP keeps «точка»");
  assert.ok(!html.includes("line-through"), "nothing struck without individual prices");
  assert.equal(design.price.network, null);
  assert.equal(design.price.validUntil, null);
  assertHas(html, design.disclaimer, "disclaimer");
});

test("таблицы умещаются на телефоне: без минимальной ширины, у колонок с ценами есть отступ", () => {
  // Найдено на iPhone 13 (390 px): таблица шире карточки — «Скидка» и «−54 %» обрезаны справа.
  const individual = render({ sphere: "restaurant", plan: "premium", individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 } }).html;
  const regular = render({ sphere: "restaurant", plan: "standard" }).html;
  for (const [what, html] of [["individual", individual], ["regular", regular]] as const) {
    assert.doesNotMatch(html, /min-w-\[/, `${what}: a fixed min width pushes the last column off a phone screen`);
    for (const table of html.match(/<table[\s\S]*?<\/table>/g) ?? []) {
      const heads = [...table.matchAll(/<th[^>]*class="([^"]*)"/g)].map((match) => match[1]);
      assert.ok(heads.length >= 3, `${what}: table heads`);
      for (const cls of heads.slice(1)) assert.match(cls, /(^|\s)(pl|px)-/, `${what}: columns after the first keep a gap: ${cls}`);
    }
  }
});
