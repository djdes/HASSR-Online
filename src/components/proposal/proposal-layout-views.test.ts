import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { phoneParts } from "@/lib/brand-docs/phone";
import { buildProposalContent } from "@/lib/proposal/content";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { PROPOSAL_WEB_LABELS } from "@/lib/proposal/link";
import { parseEmphasis } from "@/lib/proposal/rich-text";
import { SAMPLE_PROMO_LIFETIME, sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalSheet } from "@/lib/proposal/sheets";
import type { ProposalLayout, ProposalVars } from "@/lib/proposal/types";

import { ProposalLayoutView } from "./proposal-layout-views";

/*
 * Веб-версия вариантов КП «Коротко», «Вопросы и ответы», «Письмо»
 * (2026-12-05): те же тексты, что в PDF (`content.sheet`), кнопка
 * «Попробовать бесплатно» ведёт туда же, куда QR, «Скачать PDF» — на PDF
 * этого КП; контакты и оговорка. Файл `.test.ts` (без JSX).
 */

const PDF = "/kp/c/abc123def456.sig/pdf?download=1";
const CTX = sampleProposalContext({ now: new Date("2026-12-05T12:00:00+03:00") });

const REGULAR: ProposalVars = {
  sphere: "restaurant",
  plan: "standard",
  companyName: "Кафе «Ромашка»",
  addressee: "Генеральному директору Куликовой Виктории Викторовне",
  greeting: "Уважаемая Виктория Викторовна!",
  promo: SAMPLE_PROMO_LIFETIME,
  extras: { ppk: true, equipment: false },
};
const NETWORK: ProposalVars = {
  sphere: "restaurant",
  plan: "premium",
  companyName: "ООО «БФС»",
  addressee: "Генеральному директору Волкову Денису Владимировичу",
  greeting: "Уважаемый Денис Владимирович!",
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
  validUntil: "2026-12-31",
};

/** Как React экранирует текст в разметке. */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

function render(layout: Exclude<ProposalLayout, "detailed">, vars: ProposalVars) {
  const content = buildProposalContent({ ...vars, layout }, CTX);
  assert.ok(content.sheet, `${layout}: no sheet`);
  const html = renderToStaticMarkup(createElement(ProposalLayoutView, { sheet: content.sheet, design: content.design, pdfHref: PDF }));
  return { sheet: content.sheet, design: content.design, html };
}

/** Как страница рисует текст с «**жирным**»: `<strong>` вокруг помеченного, остальное — как есть. */
function rich(text: string): string {
  return parseEmphasis(text)
    .map((piece) => (piece.strong ? `<strong>${esc(piece.text)}</strong>` : esc(piece.text)))
    .join("");
}

/** Разметка без классов у `<strong>` — сравнивается с `rich()`. */
const bare = (html: string) => html.replace(/<strong\b[^>]*>/g, "<strong>");

function assertHas(html: string, text: string | null | undefined, what: string) {
  assert.ok(text, `${what}: empty in the sheet`);
  assert.ok(bare(html).includes(rich(text)), `${what} not in the page: ${text}`);
}

/** Открывающий тег элемента с `data-testid`. */
function tagOf(html: string, testId: string): string {
  const at = html.indexOf(`data-testid="${testId}"`);
  assert.ok(at >= 0, `no ${testId}`);
  return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
}

function assertShell(html: string, sheet: ProposalSheet, design: ReturnType<typeof render>["design"]) {
  assert.ok(html.includes(`data-testid="kp-layout-${sheet.kind}"`), `no kp-layout-${sheet.kind}`);
  assert.ok(tagOf(html, "kp-cta").includes(`href="${esc(design.contact.qrUrl)}"`), "the button leads not where the QR does");
  assert.ok(html.includes(esc(PROPOSAL_WEB_LABELS.start)), "no «Попробовать бесплатно»");
  assert.ok(tagOf(html, "kp-download-pdf").includes(`href="${esc(PDF)}"`), "«Скачать PDF» leads elsewhere");
  assertHas(html, design.disclaimer, "disclaimer");
  assertHas(html, design.sender.displayName, "sender");
  // Телефоны — оба, как на сайте: каждый своей ссылкой (2026-12-10).
  for (const phone of phoneParts(design.contact.phone ?? "")) assertHas(html, phone.display, "phone");
  if ("promoLine" in sheet && sheet.promoLine) assertHas(html, sheet.promoLine, "promo line");
}

test("«Коротко», обычное КП: заголовок, одна цена с пояснением, пункты, призыв, промокод под кнопкой", () => {
  const { sheet, design, html } = render("short", REGULAR);
  assert.equal(sheet.kind, "short");
  assertShell(html, sheet, design);
  assert.equal(sheet.promoLine, `Промокод ${SAMPLE_PROMO_LIFETIME.code}`);
  for (const row of sheet.headline) assertHas(html, row, "headline");
  assertHas(html, sheet.sub, "sub");
  assertHas(html, sheet.price.label, "price label");
  assertHas(html, sheet.price.amount, "amount");
  for (const unit of sheet.price.unit) assertHas(html, unit, "unit");
  assertHas(html, sheet.price.note, "price note");
  for (const bullet of sheet.bullets) assertHas(html, bullet, "bullet");
  assertHas(html, sheet.extras, "extras");
  assertHas(html, sheet.cta.title, "cta title");
  assertHas(html, sheet.cta.webText, "cta text");
  assert.ok(!html.includes(esc(sheet.cta.pdfText)), "the PDF wording «отсканируйте QR-код» on the web");
});

test("«Коротко», сеть: лесенка со ступенью клиента, сумма на сеть, срок цен", () => {
  const { sheet, design, html } = render("short", NETWORK);
  assert.equal(sheet.kind, "short");
  assertShell(html, sheet, design);
  assert.ok(sheet.ladder);
  assertHas(html, sheet.ladder.caption, "ladder caption");
  for (const step of sheet.ladder.steps) {
    assertHas(html, step.label, "step label");
    assertHas(html, step.price, "step price");
  }
  assert.equal((html.match(/data-current="true"/g) ?? []).length, 1, "one current step");
  assertHas(html, sheet.price.note, "network sum");
  assertHas(html, sheet.validUntil, "validity");
});

test("«Вопросы и ответы», обычное КП: все вопросы и ответы, таблица цен, шаги", () => {
  const { sheet, design, html } = render("faq", REGULAR);
  assert.equal(sheet.kind, "faq");
  assertShell(html, sheet, design);
  assertHas(html, sheet.title, "title");
  assertHas(html, sheet.subtitle, "subtitle");
  assertHas(html, sheet.intro, "intro");
  for (const { q, a } of sheet.questions) {
    assertHas(html, q, "question");
    assertHas(html, a, "answer");
  }
  assert.ok(sheet.price.table);
  for (const column of sheet.price.table.columns) assertHas(html, column, "column");
  for (const row of sheet.price.table.rows) {
    assertHas(html, row.label, "row");
    assertHas(html, row.monthly, "monthly");
    assertHas(html, row.total, "total");
  }
  assertHas(html, sheet.price.note, "price note");
  for (const item of sheet.steps.items) {
    assertHas(html, item.title, "step title");
    assertHas(html, item.text, "step text");
  }
});

test("«Вопросы и ответы», сеть: лесенка, сумма на сеть, срок цен", () => {
  const { sheet, design, html } = render("faq", NETWORK);
  assert.equal(sheet.kind, "faq");
  assertShell(html, sheet, design);
  assert.ok(sheet.price.ladder);
  for (const step of sheet.price.ladder.steps) {
    assertHas(html, step.label, "step label");
    assertHas(html, step.price, "step price");
  }
  assertHas(html, sheet.price.network, "network");
  assertHas(html, sheet.validUntil, "validity");
});

test("«Письмо», обычное КП: адресат, обращение, все абзацы, цена, «по кнопке ниже», P.S.", () => {
  const { sheet, design, html } = render("letter", REGULAR);
  assert.equal(sheet.kind, "letter");
  assertShell(html, sheet, design);
  for (const line of sheet.addressBlock) assertHas(html, line, "address line");
  assertHas(html, sheet.greeting, "greeting");
  for (const paragraph of sheet.paragraphs) assertHas(html, paragraph, "paragraph");
  for (const line of sheet.price) assertHas(html, line.text, "price line");
  assertHas(html, sheet.closing.web, "closing");
  assert.ok(!bare(html).includes(rich(sheet.closing.pdf)) && !html.includes("QR-коду ниже"), "the PDF wording «по QR-коду ниже» on the web");
  assertHas(html, sheet.ps, "P.S.");
});

test("«Письмо», сеть: цены сети, сумма на сеть и срок — строками цены", () => {
  const { sheet, design, html } = render("letter", NETWORK);
  assert.equal(sheet.kind, "letter");
  assertShell(html, sheet, design);
  assert.ok(sheet.price.length >= 3);
  for (const line of sheet.price) assertHas(html, line.text, "price line");
  assertHas(html, sheet.ps, "P.S.");
});

test("жирное (2026-12-05): помеченные фразы — <strong>, звёздочек на странице нет", () => {
  for (const vars of [REGULAR, NETWORK]) {
    const short = render("short", vars).html;
    const faq = render("faq", vars).html;
    const letter = render("letter", vars).html;
    for (const html of [short, faq, letter]) assert.ok(!html.includes("**"), "literal «**» on the page");
    assert.ok(bare(short).includes(`<strong>${esc("QR-код на месте")}</strong>:`), "short: no bold");
    assert.ok(bare(faq).includes("<strong>прямо разрешает</strong>"), "faq: no bold");
    assert.ok(bare(letter).includes("<strong>печатаются из сервиса</strong>"), "letter: no bold");
  }
});

test("«Email» (2026-12-11): веб-версия письма — фото, «Что вы теряете…», цена, кнопки к «Принять предложение»", () => {
  const content = buildProposalContent(
    { sphere: "education", plan: "standard", layout: "email", companyName: "МАУ «КП»", individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS] } },
    CTX,
  );
  assert.equal(content.sheet?.kind, "email");
  const html = renderToStaticMarkup(createElement(ProposalLayoutView, { sheet: content.sheet as ProposalSheet, design: content.design, pdfHref: PDF }));
  assert.ok(html.includes('data-testid="kp-email"'));
  assert.ok(html.includes("/brand/kp-email-hero.jpg"), "нет фото сверху");
  assert.ok(html.includes("Что вы теряете, оставаясь на бумаге?"));
  assert.ok(html.split('href="#kp-accept"').length - 1 >= 2, "кнопки не ведут к «Принять предложение»");
});
