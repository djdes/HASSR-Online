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

function load() {
  const contexts: Date[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/proposal/link.server": {
      loadProposalLink: async (token: string) => (token === GOOD ? { id: "abc123def456", organizationId: "org-1", vars: VARS, sentAt: SENT_AT } : null),
    },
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
  assert.deepEqual(JSON.parse(JSON.stringify((exports.metadata as { robots: unknown }).robots)), { index: false, follow: false });
  const source = readFileSync(path.join(process.cwd(), PAGE), "utf8");
  assert.match(source, /<ProposalOpenBeacon token=\{token\} \/>/);
});
