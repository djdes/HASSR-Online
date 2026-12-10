import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { proposalDateLabel } from "@/lib/proposal/content";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";

/*
 * Страница веб-версии КП `/kp/c/<токен>` (2026-12-04): лист из сохранённых
 * при отправке переменных, датой отправки; ссылка испорчена или удалена —
 * «Ссылка недействительна»; в поиск не попадает, не кэшируется.
 */

const require = createRequire(import.meta.url);
const PAGE = "src/app/kp/c/[token]/page.tsx";
const GOOD = "abc123def456.signature";
const SENT_AT = new Date("2026-12-04T10:00:00+03:00");
const VARS: ProposalVars = {
  sphere: "restaurant",
  plan: "premium",
  companyName: "ООО «БФС»",
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
  validUntil: "2026-12-31",
};

function load(vars: ProposalVars = VARS) {
  const contexts: Date[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/proposal/link.server": {
      loadProposalLink: async (token: string) => (token === GOOD ? { id: "abc123def456", organizationId: "org-1", vars, sentAt: SENT_AT } : null),
    },
    // «Принять предложение» (2026-12-10): принятия нет — карточка с кнопкой.
    "@/lib/proposal/accept.server": { loadProposalAcceptance: async () => null },
    "@/lib/proposal/context.server": {
      loadProposalContext: async (now: Date) => {
        contexts.push(now);
        return sampleProposalContext({ now });
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(path.join(process.cwd(), PAGE), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console: { ...console, warn: () => undefined, info: () => undefined },
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const Page = fakeModule.exports.default as (props: { params: Promise<{ token: string }> }) => Promise<ReactElement>;
  const render = async (token: string) => renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) }));
  return { render, contexts, exports: fakeModule.exports };
}

test("ссылка из письма: лист из сохранённых переменных, датой отправки, со строкой на сеть и сроком цен", async () => {
  const { render, contexts } = load();
  const html = await render(GOOD);
  assert.deepEqual(contexts, [SENT_AT], "prices and the date are as of the send");
  assert.ok(html.includes(proposalDateLabel(SENT_AT)), "dated by the send date");
  assert.match(html, /Для 120 объектов: было/);
  assert.match(html, /Цены действуют до 31/);
  assert.ok(html.includes(`href="/kp/c/${GOOD}/pdf?download=1"`), "«Скачать PDF» leads to the same PDF");
  assert.doesNotMatch(html, /Ссылка недействительна/);
  assert.ok(html.includes('data-testid="kp-accept"'), "«Принять предложение» на странице");
});

test("испорченная или удалённая ссылка — экран «Ссылка недействительна»", async () => {
  const { render, contexts } = load();
  const html = await render("abc123def456.forged");
  assert.match(html, /Ссылка недействительна/);
  assert.equal(contexts.length, 0);
});

test("страница не индексируется и не кэшируется; маячок открытия получает токен", () => {
  const { exports } = load();
  assert.equal(exports.dynamic, "force-dynamic");
  // noindex — в `generateMetadata` (тесты превью ниже); Next не разрешает рядом статический `metadata`.
  assert.equal(exports.metadata, undefined);
  assert.equal(typeof exports.generateMetadata, "function");
  const source = readFileSync(path.join(process.cwd(), PAGE), "utf8");
  assert.match(source, /<ProposalOpenBeacon token=\{token\} \/>/);
});

test("вариант КП из сохранённых переменных: «Коротко» — свой лист, без варианта — прежний «Подробно»", async () => {
  const short = await load({ ...VARS, layout: "short" }).render(GOOD);
  assert.ok(short.includes('data-testid="kp-layout-short"'), "the short sheet");
  assert.ok(!short.includes('data-testid="kp-price"'), "not the classic sheet");
  assert.ok(short.includes(`href="/kp/c/${GOOD}/pdf?download=1"`), "«Скачать PDF» leads to the same PDF");
  const letter = await load({ ...VARS, layout: "letter" }).render(GOOD);
  assert.ok(letter.includes('data-testid="kp-layout-letter"'), "the letter");
  const classic = await load().render(GOOD);
  assert.ok(classic.includes('data-testid="kp-price"'), "the classic sheet");
  assert.ok(!classic.includes("kp-layout-"), "no variant markup");
});

test("превью ссылки в мессенджерах: компания в заголовке, тариф, цена и пробный период в описании, картинка; в поиск — нет", async () => {
  const { exports } = load();
  const generateMetadata = exports.generateMetadata as (props: { params: Promise<{ token: string }> }) => Promise<Record<string, unknown>>;
  const meta = await generateMetadata({ params: Promise.resolve({ token: GOOD }) });
  assert.equal(meta.title, "Коммерческое предложение СЕТАП для ООО «БФС»");
  assert.match(String(meta.description), /^Тариф «Премиум» · от .+ за объект в месяц при оплате помесячно · 14 дней бесплатно$/);
  const og = meta.openGraph as { title: string; description: string; siteName: string; type: string; images: string[] };
  assert.equal(og.title, meta.title);
  assert.equal(og.description, meta.description);
  assert.equal(og.siteName, "СЕТАП");
  assert.equal(og.type, "website");
  assert.match(og.images[0], /\/og\/landing\/ru$/);
  assert.deepEqual(JSON.parse(JSON.stringify(meta.robots)), { index: false, follow: false });
  const invalid = await generateMetadata({ params: Promise.resolve({ token: "garbage" }) });
  assert.equal(invalid.title, "Коммерческое предложение");
  assert.equal(invalid.openGraph, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(invalid.robots)), { index: false, follow: false });
});

test("превью: КП без названия компании — заголовок без «для»", async () => {
  const { exports } = load({ ...VARS, companyName: undefined, individual: null });
  const generateMetadata = exports.generateMetadata as (props: { params: Promise<{ token: string }> }) => Promise<Record<string, unknown>>;
  const meta = await generateMetadata({ params: Promise.resolve({ token: GOOD }) });
  assert.equal(meta.title, "Коммерческое предложение СЕТАП");
  assert.match(String(meta.description), /в месяц за точку при оплате за год · 14 дней бесплатно$/);
});
