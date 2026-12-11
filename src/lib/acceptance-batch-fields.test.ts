import assert from "node:assert/strict";
import test from "node:test";

import {
  composeAcceptanceBatchInfo,
  hasAcceptanceBatchFields,
  splitAcceptanceBatchInfo,
} from "@/lib/acceptance-batch-fields";
import { acceptanceRowToBatchDraft, createAcceptanceRow, normalizeAcceptanceDocumentConfig } from "@/lib/acceptance-document";
import { acceptanceDocumentReceipts } from "@/lib/incoming-receipts";

test("batch fields: composed column reads back into the same fields", () => {
  const fields = { volume: "20 кг", number: "45-А", productionDate: "2026-12-08" };
  const info = composeAcceptanceBatchInfo(fields);
  assert.equal(info, "20 кг, партия 45-А, дата пр-ва 08.12.2026");
  assert.deepEqual(splitAcceptanceBatchInfo({ batchInfo: info }), fields);
});

test("batch fields: empty parts are left out of the column", () => {
  assert.equal(composeAcceptanceBatchInfo({ volume: "", number: "77", productionDate: "" }), "партия 77");
  assert.equal(composeAcceptanceBatchInfo({ volume: "", number: "", productionDate: "" }), "");
});

test("batch fields: legacy free text is parsed for the dialog", () => {
  assert.deepEqual(splitAcceptanceBatchInfo({ batchInfo: "25 кг, партия 778, 01.11.2026" }), {
    volume: "25 кг",
    number: "778",
    productionDate: "2026-11-01",
  });
  assert.deepEqual(splitAcceptanceBatchInfo({ batchInfo: "12 шт" }), { volume: "12 шт", number: "", productionDate: "" });
  assert.deepEqual(splitAcceptanceBatchInfo({}), { volume: "", number: "", productionDate: "" });
});

test("batch fields: stored fields win over the text", () => {
  const row = { batchInfo: "старый текст 5 кг", batchVolume: "10 л", batchNumber: "", productionDate: "bad" };
  assert.equal(hasAcceptanceBatchFields(row), true);
  assert.deepEqual(splitAcceptanceBatchInfo(row), { volume: "10 л", number: "", productionDate: "" });
});

test("batch fields: normalizer keeps only filled fields", () => {
  const full = createAcceptanceRow({ batchVolume: " 10 кг ", batchNumber: "A1", productionDate: "2026-12-01" });
  assert.equal(full.batchVolume, "10 кг");
  assert.equal(full.batchNumber, "A1");
  assert.equal(full.productionDate, "2026-12-01");
  const empty = createAcceptanceRow({ batchVolume: "", productionDate: "01.12.2026" });
  assert.equal("batchVolume" in empty, false);
  assert.equal("productionDate" in empty, false);
  const config = normalizeAcceptanceDocumentConfig({ rows: [{ id: "r", productName: "Мука", batchNumber: "9" }] });
  assert.equal(config.rows[0].batchNumber, "9");
});

test("batch fields: batch number is not taken for the quantity", () => {
  const row = createAcceptanceRow({
    productName: "Мука",
    batchNumber: "1234",
    batchInfo: composeAcceptanceBatchInfo({ volume: "", number: "1234", productionDate: "" }),
  });
  assert.equal(acceptanceRowToBatchDraft(row).quantity, 0);
  const [receipt] = acceptanceDocumentReceipts({ id: "d", templateCode: "incoming_raw_materials_control", config: { rows: [row] } });
  assert.equal(receipt.quantity, 0);
  assert.equal(receipt.batchNumber, "1234");

  const withVolume = createAcceptanceRow({ productName: "Мука", batchVolume: "15 кг", batchNumber: "1234", productionDate: "2026-12-02" });
  const [second] = acceptanceDocumentReceipts({ id: "d", templateCode: "incoming_raw_materials_control", config: { rows: [withVolume] } });
  assert.equal(second.quantity, 15);
  assert.equal(second.unit, "kg");
  assert.equal(second.productionDate, "2026-12-02");
});
