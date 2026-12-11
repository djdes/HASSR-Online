import assert from "node:assert/strict";
import test from "node:test";

import { buildClosingLines } from "@/lib/closing-documents/build";

import { buildInvoiceDraft, invoiceVariantFilename } from "./build";
import { invoicePurpose, renderInvoicePdf } from "./pdf";
import {
  NON_SUBSCRIPTION_TARIFF_KEYS,
  SERVICE_TARIFF_KEY,
  readServiceLine,
  serviceBundleConfig,
  serviceLineTotals,
  type ServiceLine,
} from "./service-line";

const LINE: ServiceLine = {
  title: "Услуга по настройке программного обеспечения (7 объектов)",
  qty: 1,
  unit: "усл. ед.",
  priceRub: 35000,
  discountPercent: 10,
};

const party = { name: "ООО «Тест»", inn: "7700000000", kpp: null, ogrn: null, address: null, head: null };
const seller = { ...party, head: { post: "Директор", name: "Иванов Иван Иванович" }, bank: { name: "Банк", bik: "044525225", account: "40702810000000000000", corrAccount: "30101810400000000225" } };

test("35 000 ₽ со скидкой 10 % — 31 500 ₽", () => {
  assert.deepEqual(serviceLineTotals(LINE), { unitRub: 31500, sumRub: 31500, fullRub: 35000, discountRub: 3500 });
  assert.deepEqual(serviceLineTotals({ qty: 2, priceRub: 1000, discountPercent: 0, discountRub: 300 }), { unitRub: 850, sumRub: 1700, fullRub: 2000, discountRub: 300 });
  assert.equal(serviceLineTotals({ qty: 1, priceRub: 100, discountPercent: 0, discountRub: 500 }).sumRub, 0);
});

test("строка услуги переживает bundleConfig заказа", () => {
  assert.deepEqual(readServiceLine(serviceBundleConfig(LINE)), LINE);
  assert.equal(readServiceLine({ temp: 2 }), null);
  assert.equal(readServiceLine(null), null);
  assert.ok(NON_SUBSCRIPTION_TARIFF_KEYS.includes(SERVICE_TARIFF_KEY));
});

test("счёт на услугу: строка по цене без скидки, скидка отдельно, к оплате — со скидкой", () => {
  const draft = buildInvoiceDraft({
    order: { id: 126, createdAt: new Date("2026-12-11T08:00:00Z"), amountRub: 31500, bundleConfig: serviceBundleConfig(LINE) },
    tariff: null,
    seller,
    buyer: party,
    purpose: "service",
    service: LINE,
  });
  assert.equal(draft.lines.length, 1);
  assert.equal(draft.lines[0].title, LINE.title);
  assert.equal(draft.lines[0].priceRub, 35000);
  assert.equal(draft.lines[0].sumRub, 35000);
  assert.equal(draft.discountRub, 3500);
  assert.equal(draft.totalRub, 31500);
  assert.match(invoicePurpose(draft), /^Оплата по счёту № 126 от 11\.12\.2026\. Услуга по настройке программного обеспечения \(7 объектов\)\. Без НДС$/);
  assert.match(draft.afterPayment ?? "", /Услуга оказывается/);

  const plainPdf = renderInvoicePdf(draft, { facsimile: null, stamp: null });
  const brand = { nameShort: "ООО «Тест»", nameFull: "ООО «Тест»", inn: "7700000000", kpp: "", ogrn: "", address: "", phone: "+7 900 000-00-00", email: "a@b.ru", site: "wesetup.ru", head: { post: "Директор", name: "Иванов И. И." }, bank: seller.bank };
  const brandedPdf = renderInvoicePdf(draft, { facsimile: null, stamp: null }, { brand, letterhead: true });
  assert.equal(plainPdf.subarray(0, 4).toString(), "%PDF");
  assert.equal(brandedPdf.subarray(0, 4).toString(), "%PDF");
  assert.notEqual(brandedPdf.length, plainPdf.length);
});

test("УПД по оплаченному счёту на услугу — та же строка", () => {
  const lines = buildClosingLines({
    order: { id: 126, amountRub: 31500, pointsSpent: 0, paidAt: new Date(), description: "", tariffKey: SERVICE_TARIFF_KEY, bundleConfig: serviceBundleConfig(LINE) },
    tariff: null,
    subscriptionEnd: null,
    organization: { name: "x", inn: null, address: null, legalProfile: null },
    requisites: {} as never,
  });
  assert.deepEqual(lines.map((line) => [line.title, line.sumRub]), [[LINE.title, 31500]]);
});

test("имя файла: на бланке и без печати", () => {
  const base = { ascii: "Invoice-126.pdf", utf8: "Счёт-126.pdf" };
  assert.deepEqual(invoiceVariantFilename(base, {}), base);
  assert.deepEqual(invoiceVariantFilename(base, { branded: true, plain: true }), { ascii: "Invoice-126-blank-bez-pechati.pdf", utf8: "Счёт-126 на бланке, без печати.pdf" });
});
