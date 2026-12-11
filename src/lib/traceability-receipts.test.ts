import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptanceDocumentReceipts,
  buildTraceabilityReceipts,
  extractBatchNumber,
  extractProductionDate,
  matchesReceiptQuery,
  receiptToIncomingFields,
} from "@/lib/traceability-receipts";

test("номер партии из «Объём, номер партии, дата пр-ва»", () => {
  assert.equal(extractBatchNumber("10 кг, партия 1234, 01.12.2026"), "1234");
  assert.equal(extractBatchNumber("Партия № А-15/2"), "А-15/2");
  assert.equal(extractBatchNumber("25 шт, п. 77"), "77");
  assert.equal(extractBatchNumber("lot: 5B"), "5B");
  assert.equal(extractBatchNumber("№ 900"), "900");
  // Без пометки число объёма за номер не берём.
  assert.equal(extractBatchNumber("10 кг 01.12.2026"), "");
  assert.equal(extractBatchNumber("партия от поставщика"), "");
  assert.equal(extractBatchNumber(null), "");
});

test("дата производства: дд.мм.гггг, дд.мм.гг, ISO; невозможная дата — пусто", () => {
  assert.equal(extractProductionDate("10 кг, партия 1234, 01.12.2026"), "2026-12-01");
  assert.equal(extractProductionDate("пр-во 5.11.26"), "2026-11-05");
  assert.equal(extractProductionDate("2026-10-30"), "2026-10-30");
  assert.equal(extractProductionDate("31.02.2026"), "");
  assert.equal(extractProductionDate("10 кг"), "");
});

const DOC = {
  id: "doc1",
  templateCode: "incoming_raw_materials_control",
  config: {
    rows: [
      {
        id: "r1",
        deliveryDate: "2026-12-05",
        productName: "Крахмал Lyckeby",
        supplier: "ООО Тара-Сервис",
        batchInfo: "25 кг, партия 778, 01.11.2026",
        shelfLifeDate: "2027-11-01",
        acceptanceDecision: "accept",
      },
      { id: "r2", deliveryDate: "2026-12-06", productName: "Мука", acceptanceDecision: "reject" },
      { id: "r3", deliveryDate: "2026-12-07", productName: "  " },
      {
        id: "r4",
        deliveryDate: "2026-12-08",
        productName: "Сахар",
        manufacturerSupplier: "Сахарный завод",
        batchInfo: "40 шт",
        batchId: "b1",
        batchCode: "B-20261208-001",
      },
    ],
  },
};

test("строки приёмки → поступления: без отклонённых и пустых", () => {
  const receipts = acceptanceDocumentReceipts(DOC);
  assert.deepEqual(
    receipts.map((item) => item.productName),
    ["Крахмал Lyckeby", "Сахар"],
  );
  const [starch, sugar] = receipts;
  assert.equal(starch.source, "acceptance");
  assert.equal(starch.supplier, "ООО Тара-Сервис");
  assert.equal(starch.batchNumber, "778");
  assert.equal(starch.productionDate, "2026-11-01");
  assert.equal(starch.receivedAt, "2026-12-05");
  assert.equal(starch.expiryDate, "2027-11-01");
  assert.equal(starch.quantity, 25);
  assert.equal(starch.unit, "kg");
  assert.equal(starch.journalCode, "incoming_raw_materials_control");
  assert.equal(sugar.supplier, "Сахарный завод");
  assert.equal(sugar.batchNumber, "B-20261208-001");
  assert.equal(sugar.unit, "pcs");
});

test("битый config не ломает сборку", () => {
  assert.deepEqual(acceptanceDocumentReceipts({ id: "x", templateCode: "incoming_control", config: null }), []);
  assert.deepEqual(acceptanceDocumentReceipts({ id: "x", templateCode: "incoming_control", config: { rows: "no" } }), []);
});

test("общий список: строка с заведённой партией — один раз, партией; новые сверху", () => {
  const receipts = buildTraceabilityReceipts({
    documents: [DOC],
    batches: [
      {
        id: "b1",
        code: "B-20261208-001",
        productName: "Сахар",
        supplier: "Сахарный завод",
        quantity: 40,
        unit: "pcs",
        receivedAt: new Date("2026-12-08T00:00:00Z"),
        expiryDate: null,
      },
      {
        id: "b2",
        code: "B-20261201-001",
        productName: "Соль",
        supplier: null,
        quantity: 3,
        unit: "kg",
        receivedAt: "2026-12-01T10:00:00.000Z",
        expiryDate: null,
      },
    ],
  });
  assert.deepEqual(
    receipts.map((item) => `${item.source}:${item.productName}`),
    ["batch:Сахар", "acceptance:Крахмал Lyckeby", "batch:Соль"],
  );
  assert.equal(receipts[0].batchId, "b1");
  // У строки приёмки связи со складом нет.
  assert.equal(receipts[1].batchId, "");
});

test("строка приёмки с партией, которой нет в списке, остаётся строкой приёмки", () => {
  const receipts = buildTraceabilityReceipts({ documents: [DOC], batches: [] });
  const sugar = receipts.find((item) => item.productName === "Сахар");
  assert.equal(sugar?.source, "acceptance");
  assert.equal(sugar?.batchId, "");
  assert.equal(sugar?.batchNumber, "B-20261208-001");
});

test("ограничение количества", () => {
  const receipts = buildTraceabilityReceipts({ documents: [DOC], batches: [], limit: 1 });
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].productName, "Сахар");
});

test("поиск: название, поставщик, номер; регистр и ё/е не важны", () => {
  const [starch] = acceptanceDocumentReceipts(DOC);
  assert.equal(matchesReceiptQuery(starch, "КРАХ"), true);
  assert.equal(matchesReceiptQuery(starch, "тара"), true);
  assert.equal(matchesReceiptQuery(starch, "778"), true);
  assert.equal(matchesReceiptQuery(starch, ""), true);
  assert.equal(matchesReceiptQuery(starch, "мёд"), false);
  assert.equal(
    matchesReceiptQuery({ ...starch, productName: "Мед липовый" }, "мёд"),
    true,
  );
});

test("подстановка в строку прослеживаемости: кг, шт., граммы, связь только у партии", () => {
  const [starch, sugar] = acceptanceDocumentReceipts(DOC);
  assert.deepEqual(receiptToIncomingFields(starch), {
    rawMaterialName: "Крахмал Lyckeby",
    batchNumber: "778",
    batchId: "",
    packagingDate: "2026-11-01",
    quantityKg: "25",
    quantityPieces: "",
  });
  assert.equal(receiptToIncomingFields(sugar).quantityPieces, "40");
  assert.equal(receiptToIncomingFields({ ...starch, unit: "g", quantity: 500 }).quantityKg, "0.5");
  assert.equal(receiptToIncomingFields({ ...starch, quantity: 0 }).quantityKg, "");
  assert.equal(
    receiptToIncomingFields({ ...starch, source: "batch", batchId: "b9" }).batchId,
    "b9",
  );
});
