import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";

/*
 * Счёт из карточки клиента по индивидуальным ценам КП (2026-12-04): сумма
 * — та, что посчитал `quoteCheckout` по ценам КП; промокод и скидка навсегда
 * к ней не применяются, в описании заказа — цена за точку.
 */

const FILE = path.join(process.cwd(), "src/lib/invoices/service.ts");
const require = createRequire(FILE);
const NOW = new Date("2026-12-04T09:00:00.000Z");
const PRICES = { plan: "premium" as const, cycle: "month" as const, tiers: [...DEFAULT_INDIVIDUAL_TIERS] };
const plain = (value: string) => value.replace(/\s/g, " ");

function quoteFor(individualPriceRub: number | null) {
  const target = { tier: "premium", cycle: "month", points: 120 };
  const amount = individualPriceRub === null ? 478_800 : 179_880;
  return {
    ok: true,
    target,
    tariffKey: "premium_month",
    title: "Тариф «Премиум» помесячно, 120 точек",
    periodDays: 30,
    change: { kind: "new", target, periodPriceRub: amount, creditRub: 0, differenceRub: 0, amountRub: amount, periodStart: NOW, periodEnd: new Date(NOW.getTime() + 30 * 86_400_000), remainingDays: 0 },
    offer: { baseRub: amount, priceRub: amount, discountRub: 0, promotion: null, tariffKey: "premium_month", tariffTitle: "Премиум", periodDays: 30, promotionEndsAt: null },
    pointsInUse: 1,
    activeUsers: 0,
    base: null,
    individualPriceRub,
  };
}

function load(individualPriceRub: number | null) {
  const quoteCalls: Array<Record<string, unknown>> = [];
  const creates: Array<Record<string, unknown>> = [];
  let discountCalls = 0;
  const mocks: Record<string, unknown> = {
    "@/lib/balance/constants": { formatPoints: (value: number) => String(value) },
    "@/lib/balance/topup": { settlePaidOrder: async () => undefined },
    "@/lib/balance/topup-core": { TOPUP_TARIFF_KEY: "balance_topup", isTopupOrder: () => false, topupOrderDescription: () => "" },
    "@/lib/closing-documents/build": { buildBuyerSnapshot: () => ({ name: "ООО «БФС»", inn: "7701234567" }), buildSellerSnapshot: () => ({}) },
    "@/lib/closing-documents/requisites": { readPlatformRequisites: async () => ({}), readLegalImage: async () => null },
    "@/lib/db": {
      db: {
        organization: {
          findUnique: async () => ({ name: "БФС", inn: "7701234567", address: "Москва", legalProfileJson: null, legalFullName: "ООО «БФС»", subscriptionEnd: null }),
        },
        paymentOrder: {
          findFirst: async () => null,
          findMany: async () => [],
          create: async ({ data }: { data: Record<string, unknown> }) => {
            creates.push(data);
            return { id: 1, ...data };
          },
          updateMany: async () => ({ count: 0 }),
        },
      },
    },
    // Заказ с балансом (заказы, 11.12.2026): сумма заказа — в amountRub, баланс не трогаем.
    "@/lib/client-orders/orders.server": {
      placeOrderWithBalance: async ({ data, totalRub }: { data: Record<string, unknown>; totalRub: number }) => {
        creates.push({ ...data, amountRub: totalRub });
        return { order: { id: 1, ...data, amountRub: totalRub, pointsSpent: 0 }, split: { totalRub, fromBalanceRub: 0, toInvoiceRub: totalRub }, paid: false };
      },
      cancelPendingOrders: async () => 0,
      cancelPendingOrder: async () => false,
    },
    "@/lib/blank-download-lead.server": { recordGuestInvoiceLead: async () => undefined },
    "@/lib/email": { sendInvoiceEmail: async () => undefined },
    "@/i18n/locales": { resolveLocale: () => "ru" },
    "@/lib/payment-fulfillment": { completePaidOrder: async () => undefined },
    "@/lib/platform-admin": { notifyPlatformAdmin: async () => undefined },
    "@/lib/telegram": { escapeTelegramHtml: (value: string) => value },
    "@/lib/promo/checkout": {
      resolveCheckoutDiscount: async () => {
        discountCalls += 1;
        return { ok: true, applied: null };
      },
    },
    "@/lib/promo/discounts": { lifetimeTerm: () => null },
    "@/lib/plan-checkout.server": {
      quoteCheckout: async (args: Record<string, unknown>) => {
        quoteCalls.push(args);
        return quoteFor(individualPriceRub);
      },
    },
    "@/lib/robokassa": { isTestMode: () => false },
    "@/lib/tariffs": { readTariffAny: async () => null },
    "@/lib/brand-docs/pdf-kit": { brandSeller: () => ({}) },
    "./build": { INVOICE_VALID_DAYS: 5, buildInvoiceDraft: () => ({}), formatRuDate: () => "", invoiceRequisitesReady: () => true },
    "./guest": { readGuestBuyer: () => null },
    "./pdf": { renderInvoicePdf: async () => Buffer.from("") },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console: { ...console, info: () => undefined },
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const createInvoiceOrder = fakeModule.exports.createInvoiceOrder as (args: Record<string, unknown>) => Promise<{ ok: boolean }>;
  return { createInvoiceOrder, quoteCalls, creates, discounts: () => discountCalls };
}

const ARGS = { organizationId: "org-1", userId: "root-1", email: "manager@wesetup.example", target: { tier: "premium", cycle: "month", points: 120 }, allowIndividual: true };

test("invoice at the stored KP prices: the quoted amount, no promo code, no lifetime discount, price in the description", async () => {
  const harness = load(1499);
  const result = await harness.createInvoiceOrder({ ...ARGS, promoCode: "ROMASHKA10", individual: PRICES });
  assert.equal(result.ok, true);
  assert.deepEqual(harness.quoteCalls[0].individual, PRICES);
  assert.equal(harness.discounts(), 0, "промокод и скидка навсегда не считаются");
  const data = harness.creates[0];
  assert.equal(data.amountRub, 179_880);
  assert.equal(data.promoCode, null);
  assert.equal(data.lifetimeDiscountId, null);
  assert.equal(data.discountRub, 0);
  assert.match(plain(String(data.description)), /индивидуальная цена 1 499 ₽ за точку в месяц/);
});

test("invoice without stored prices: promo code and lifetime discount are resolved as before", async () => {
  const harness = load(null);
  const result = await harness.createInvoiceOrder({ ...ARGS, promoCode: "ROMASHKA10" });
  assert.equal(result.ok, true);
  assert.equal(harness.quoteCalls[0].individual ?? null, null);
  assert.equal(harness.discounts(), 1);
  assert.doesNotMatch(String(harness.creates[0].description), /индивидуальная цена/);
});
