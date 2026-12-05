import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { applyPromotion, type AppliedPromotion } from "@/lib/promo/promotions";
import { DEFAULT_PLAN_RATES, planPeriodPriceRub } from "@/lib/tariff-plans";

/*
 * Счёт из карточки клиента по индивидуальным ценам последнего КП
 * (2026-12-04): сумма — цена строки × точки × месяцы, акция не действует;
 * другой тариф или период — отказ с понятным текстом; без цен КП — как раньше.
 */

const FILE = path.join(process.cwd(), "src/lib/plan-checkout.server.ts");
const require = createRequire(FILE);
const NOW = new Date("2026-12-04T09:00:00.000Z");
const PROMOTION: AppliedPromotion = { id: "promo-1", title: "Зима", percent: 20, startsAt: "2026-12-01T00:00:00.000Z", endsAt: "2026-12-31T21:00:00.000Z" };
const ALL = { month: true, year: true };
const PRICES = { plan: "premium" as const, cycle: "month" as const, tiers: [...DEFAULT_INDIVIDUAL_TIERS] };

type Quote = {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  offer?: { baseRub: number; priceRub: number; promotion: AppliedPromotion | null };
  individualPriceRub?: number | null;
};
type QuoteCheckout = (args: Record<string, unknown>) => Promise<Quote>;

function load(): QuoteCheckout {
  const mocks: Record<string, unknown> = {
    "@/lib/tariffs": {
      readPlanPricing: async () => ({ rates: DEFAULT_PLAN_RATES, available: { standard: ALL, premium: ALL, vip: ALL }, legacyMonthlyRub: 1990 }),
    },
    "@/lib/billing.server": { loadAccountBilling: async () => null },
    "@/lib/promo/offer": { readActivePromotion: async () => PROMOTION },
    "@/lib/db": { db: {} },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  return fakeModule.exports.quoteCheckout as QuoteCheckout;
}

const quoteCheckout = load();
const ask = (target: Record<string, unknown>, individual: unknown) =>
  quoteCheckout({ organizationId: "org-1", target, now: NOW, allowIndividual: true, individual });

test("stored KP prices, same tariff and period: row price × points, no promotion", async () => {
  const quote = await ask({ tier: "premium", cycle: "month", points: 120 }, PRICES);
  assert.equal(quote.ok, true);
  assert.equal(quote.offer?.baseRub, 179_880);
  assert.equal(quote.offer?.priceRub, 179_880);
  assert.equal(quote.offer?.promotion, null);
  assert.equal(quote.individualPriceRub, 1499);
});

test("stored KP prices for another tariff or period: 400 with a plain message", async () => {
  const year = await ask({ tier: "premium", cycle: "year", points: 120 }, PRICES);
  assert.equal(year.ok, false);
  assert.equal(year.status, 400);
  assert.equal(year.code, "individual");
  assert.equal(year.error, "Индивидуальные цены согласованы для тарифа «Премиум», помесячно — выберите его или выставьте счёт по прайсу");
  const standard = await ask({ tier: "standard", cycle: "year", points: 2 }, { ...PRICES, cycle: "year" });
  assert.equal(standard.error, "Индивидуальные цены согласованы для тарифа «Премиум», за год — выберите его или выставьте счёт по прайсу");
});

test("without stored prices: list price with the active promotion, as before", async () => {
  const quote = await ask({ tier: "premium", cycle: "month", points: 120 }, null);
  const list = planPeriodPriceRub(DEFAULT_PLAN_RATES, "premium", "month", 120);
  assert.equal(quote.ok, true);
  assert.equal(quote.offer?.baseRub, list);
  assert.equal(quote.offer?.priceRub, applyPromotion(list, PROMOTION).priceRub);
  assert.equal(quote.offer?.promotion?.id, "promo-1");
  assert.equal(quote.individualPriceRub, null);
});
