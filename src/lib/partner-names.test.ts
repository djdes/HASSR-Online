import assert from "node:assert/strict";
import test from "node:test";

import { collectPartnerNamesFromConfig, mergePartnerNames, PARTNER_JOURNAL_CODES } from "@/lib/partner-names";

test("журналы с поставщиками и производителями", () => {
  for (const code of ["incoming_control", "incoming_raw_materials_control", "perishable_rejection", "product_writeoff"]) {
    assert.ok((PARTNER_JOURNAL_CODES as readonly string[]).includes(code), code);
  }
});

test("из строк и списков документа: свежие строки первыми, без повторов", () => {
  const names = collectPartnerNamesFromConfig({
    rows: [
      { manufacturer: "HENAN TEANMIMI SUGAR", supplier: "ООО РЕВАДА ЭКО" },
      { manufacturer: "AGRO GREEN FOR TRADE, Египет", supplier: "ООО АГРОАЙС" },
      { manufacturer: "  henan   teanmimi sugar ", supplier: "" },
    ],
    manufacturers: ["Завод старый", "AGRO GREEN FOR TRADE, Египет"],
    suppliers: ["ООО Ромашка"],
  });
  assert.deepEqual(names.manufacturer, ["henan teanmimi sugar", "AGRO GREEN FOR TRADE, Египет", "Завод старый"]);
  assert.deepEqual(names.supplier, ["ООО АГРОАЙС", "ООО РЕВАДА ЭКО", "ООО Ромашка"]);
});

test("общая графа «Производитель/поставщик» — в оба списка; поставщик шапки списания — в поставщики", () => {
  const incoming = collectPartnerNamesFromConfig({ rows: [{ manufacturerSupplier: "ИП Петров" }] });
  assert.deepEqual(incoming, { manufacturer: ["ИП Петров"], supplier: ["ИП Петров"] });
  const writeoff = collectPartnerNamesFromConfig({ supplierName: "ООО Склад", rows: [{ productName: "Молоко" }] });
  assert.deepEqual(writeoff, { manufacturer: [], supplier: ["ООО Склад"] });
});

test("битый конфиг не роняет перенос", () => {
  assert.deepEqual(collectPartnerNamesFromConfig(null), { manufacturer: [], supplier: [] });
  assert.deepEqual(collectPartnerNamesFromConfig({ rows: "нет", manufacturers: [1, null, ""] }), {
    manufacturer: [],
    supplier: [],
  });
});

test("слияние документов без повторов", () => {
  const merged = mergePartnerNames([
    { manufacturer: ["А"], supplier: ["Б"] },
    { manufacturer: ["а", "В"], supplier: ["Г"] },
  ]);
  assert.deepEqual(merged, { manufacturer: ["А", "В"], supplier: ["Б", "Г"] });
});
