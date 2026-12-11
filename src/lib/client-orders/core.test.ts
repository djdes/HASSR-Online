import assert from "node:assert/strict";
import test from "node:test";

import { passThroughEntries } from "@/lib/balance/payment-ledger";
import { buildClosingLines } from "@/lib/closing-documents/build";
import { buildInvoiceDraft } from "@/lib/invoices/build";
import { renderInvoicePdf } from "@/lib/invoices/pdf";
import { SERVICE_TARIFF_KEY, serviceBundleConfig, type ServiceLine } from "@/lib/invoices/service-line";

import {
  clientOrderKind,
  clientOrderStatus,
  isListedClientOrder,
  pickOrdersToSettle,
  splitNote,
  splitOrderPayment,
} from "./core";

const LINE: ServiceLine = {
  title: "Услуга по настройке программного обеспечения (7 объектов)",
  qty: 1,
  unit: "усл. ед.",
  priceRub: 35000,
  discountPercent: 10,
};

test("галочка стоит: списываем остаток баланса, на недостающее — счёт", () => {
  assert.deepEqual(splitOrderPayment({ totalRub: 31500, balanceRub: 0, useBalance: true }), { totalRub: 31500, fromBalanceRub: 0, toInvoiceRub: 31500 });
  assert.deepEqual(splitOrderPayment({ totalRub: 31500, balanceRub: 10000, useBalance: true }), { totalRub: 31500, fromBalanceRub: 10000, toInvoiceRub: 21500 });
  assert.deepEqual(splitOrderPayment({ totalRub: 31500, balanceRub: 40000, useBalance: true }), { totalRub: 31500, fromBalanceRub: 31500, toInvoiceRub: 0 });
});

test("галочки нет — счёт на всю сумму, баланс не трогаем", () => {
  assert.deepEqual(splitOrderPayment({ totalRub: 31500, balanceRub: 40000, useBalance: false }), { totalRub: 31500, fromBalanceRub: 0, toInvoiceRub: 31500 });
  assert.equal(splitOrderPayment({ totalRub: 100, balanceRub: Number.NaN, useBalance: true }).fromBalanceRub, 0);
  assert.equal(splitOrderPayment({ totalRub: 100, balanceRub: -5, useBalance: true }).fromBalanceRub, 0);
});

test("тип и статус заказа", () => {
  assert.equal(clientOrderKind("balance_topup"), null);
  assert.equal(clientOrderKind(SERVICE_TARIFF_KEY), "service");
  assert.equal(clientOrderKind("plan_standard_year"), "subscription");
  assert.equal(clientOrderStatus({ status: "pending", tariffKey: SERVICE_TARIFF_KEY }), "awaiting");
  assert.equal(clientOrderStatus({ status: "paid", tariffKey: SERVICE_TARIFF_KEY }), "paid");
  assert.equal(clientOrderStatus({ status: "paid", tariffKey: SERVICE_TARIFF_KEY, fulfilledAt: new Date() }), "done");
  assert.equal(clientOrderStatus({ status: "completed", tariffKey: "plan_vip_month" }), "paid");
  assert.equal(clientOrderStatus({ status: "paid", tariffKey: "plan_vip_month", refundedAt: new Date() }), "refunded");
  assert.equal(clientOrderStatus({ status: "expired", tariffKey: SERVICE_TARIFF_KEY }), "cancelled");
});

test("в списке нет пополнений и брошенных попыток кассы", () => {
  assert.equal(isListedClientOrder({ tariffKey: "balance_topup", status: "paid", paymentMethod: "card" }), false);
  assert.equal(isListedClientOrder({ tariffKey: "plan_standard_year", status: "pending", paymentMethod: "card" }), false);
  assert.equal(isListedClientOrder({ tariffKey: "plan_standard_year", status: "expired", paymentMethod: "card" }), false);
  assert.equal(isListedClientOrder({ tariffKey: "plan_standard_year", status: "paid", paymentMethod: "card" }), true);
  assert.equal(isListedClientOrder({ tariffKey: SERVICE_TARIFF_KEY, status: "pending", paymentMethod: "invoice" }), true);
  assert.equal(isListedClientOrder({ tariffKey: SERVICE_TARIFF_KEY, status: "paid", paymentMethod: "balance" }), true);
});

test("автосписание после пополнения: от старых к новым, что не влезает — пропускаем", () => {
  const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T10:00:00Z`);
  const orders = [
    { id: 3, amountRub: 5000, createdAt: at(3) },
    { id: 1, amountRub: 21500, createdAt: at(1) },
    { id: 2, amountRub: 9000, createdAt: at(2) },
  ];
  assert.deepEqual(pickOrdersToSettle(orders, 30000).map((o) => o.id), [1, 3]);
  assert.deepEqual(pickOrdersToSettle(orders, 4000).map((o) => o.id), []);
  assert.deepEqual(pickOrdersToSettle(orders, 50000).map((o) => o.id), [1, 2, 3]);
});

test("строка для уведомлений", () => {
  assert.equal(splitNote({ fromBalanceRub: 10000, toInvoiceRub: 21500 }), `с баланса ${(10000).toLocaleString("ru-RU")} ₽, по счёту ${(21500).toLocaleString("ru-RU")} ₽`);
  assert.match(splitNote({ fromBalanceRub: 500, toInvoiceRub: 0 }), /^оплачено с баланса/);
});

const party = { name: "ООО «Тест»", inn: "7700000000", kpp: null, ogrn: null, address: null, head: null };
const seller = { ...party, head: { post: "Директор", name: "Иванов Иван Иванович" }, bank: { name: "Банк", bik: "044525225", account: "40702810000000000000", corrAccount: "30101810400000000225" } };

test("счёт на остаток: Итого 35 000, Скидка 3 500, Оплачено с баланса 10 000, к оплате 21 500", () => {
  const draft = buildInvoiceDraft({
    order: { id: 130, createdAt: new Date("2026-12-11T08:00:00Z"), amountRub: 21500, pointsSpent: 10000, bundleConfig: serviceBundleConfig(LINE) },
    tariff: null,
    seller,
    buyer: party,
    purpose: "service",
    service: LINE,
  });
  assert.equal(draft.lines[0].sumRub, 35000);
  assert.equal(draft.discountRub, 3500);
  assert.equal(draft.paidFromBalanceRub, 10000);
  assert.equal(draft.totalRub, 21500);
  assert.equal(renderInvoicePdf(draft, { facsimile: null, stamp: null }).subarray(0, 4).toString(), "%PDF");
});

test("счёт на подписку с баллами: строка на полную сумму, к оплате — остаток", () => {
  const draft = buildInvoiceDraft({
    order: { id: 131, createdAt: new Date("2026-12-11T08:00:00Z"), amountRub: 7000, pointsSpent: 3000, bundleConfig: null },
    tariff: { title: "Стандарт", periodDays: 365, priceRub: 10000 },
    seller,
    buyer: party,
  });
  assert.equal(draft.lines.reduce((sum, line) => sum + line.sumRub, 0), 10000);
  assert.equal(draft.paidFromBalanceRub, 3000);
  assert.equal(draft.totalRub, 7000);
});

test("без списания с баланса счёт прежний", () => {
  const draft = buildInvoiceDraft({
    order: { id: 126, createdAt: new Date("2026-12-11T08:00:00Z"), amountRub: 31500, bundleConfig: serviceBundleConfig(LINE) },
    tariff: null,
    seller,
    buyer: party,
    purpose: "service",
    service: LINE,
  });
  assert.equal(draft.paidFromBalanceRub, 0);
  assert.equal(draft.totalRub, 31500);
});

test("УПД по заказу с частью с баланса — только деньги заказа", () => {
  const base = { id: 130, paidAt: new Date(), description: "", tariffKey: SERVICE_TARIFF_KEY, bundleConfig: serviceBundleConfig(LINE) };
  const input = (amountRub: number, pointsSpent: number) => ({
    order: { ...base, amountRub, pointsSpent },
    tariff: null,
    subscriptionEnd: null,
    organization: { name: "x", inn: null, address: null, legalProfile: null },
    requisites: {} as never,
  });
  assert.deepEqual(buildClosingLines(input(21500, 10000)).map((line) => [line.title, line.sumRub]), [[LINE.title, 21500]]);
  assert.deepEqual(buildClosingLines(input(31500, 0)).map((line) => [line.title, line.sumRub]), [[LINE.title, 31500]]);
});

test("оплата счёта на услугу проходит через баланс: пополнение и «Оплата заказа»", () => {
  const entries = passThroughEntries({
    id: 130,
    tariffKey: SERVICE_TARIFF_KEY,
    status: "paid",
    amountRub: 21500,
    organizationId: "org",
    paymentMethod: "invoice",
    description: `${LINE.title} (заказ; скидка 3 500 ₽)`,
    isTest: false,
    heldAt: null,
    refundedAt: null,
  });
  assert.ok(entries.ok);
  if (!entries.ok) return;
  assert.equal(entries.credit.amount, 21500);
  assert.equal(entries.debit.amount, -21500);
  assert.equal(entries.debit.kind, "order_spend");
  assert.equal(entries.debit.description, `Оплата заказа №130: ${LINE.title}`);
  assert.equal(entries.credit.description, "Пополнение по счёту, заказ №130");
});
