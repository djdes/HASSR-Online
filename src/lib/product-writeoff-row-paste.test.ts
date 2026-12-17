import assert from "node:assert/strict";
import test from "node:test";

import { createProductWriteoffRow } from "@/lib/product-writeoff-document";
import { buildPastedProductWriteoffRows, parseProductWriteoffClipboardRow } from "@/lib/product-writeoff-row-paste";

const yogurt = createProductWriteoffRow({
  id: "row-1",
  productName: "Йогурт 2,5%",
  batchNumber: "A-17",
  productionDate: "02.12.2026",
  quantity: "12 шт",
  discrepancyDescription: "Вздутие упаковки",
  action: "Возврат поставщику",
  lossRecordId: "loss-1",
});

test("из буфера: без связи с «Учётом потерь»", () => {
  const parsed = parseProductWriteoffClipboardRow(JSON.parse(JSON.stringify(yogurt)));
  assert.ok(parsed);
  assert.equal(parsed.lossRecordId, undefined);
  assert.equal(parsed.productName, "Йогурт 2,5%");
  assert.equal(parseProductWriteoffClipboardRow(null), null);
});

test("вставка в другой акт: ТМЦ, несоответствие и действие из копии, партия/дата/количество — из окна", () => {
  const rows = buildPastedProductWriteoffRows({
    source: [yogurt],
    edits: [
      { index: 0, batchNumber: " A-18 ", productionDate: "05.12.2026", quantity: "8 шт" },
      { index: 3, batchNumber: "x", productionDate: "", quantity: "" },
    ],
  });
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.notEqual(row.id, yogurt.id);
  assert.equal(row.productName, "Йогурт 2,5%");
  assert.equal(row.batchNumber, "A-18");
  assert.equal(row.productionDate, "05.12.2026");
  assert.equal(row.quantity, "8 шт");
  assert.equal(row.discrepancyDescription, "Вздутие упаковки");
  assert.equal(row.action, "Возврат поставщику");
  assert.equal(row.lossRecordId, undefined);
});
