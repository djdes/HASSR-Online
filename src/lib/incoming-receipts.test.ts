import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptanceDocumentReceipts,
  buildIncomingReceipts,
  extractBatchNumber,
  extractProductionDate,
  matchesReceiptQuery,
  formatRuDay,
  receiptDays,
  receiptQuantityLabel,
  receiptToIncomingFields,
  receiptToMetalImpurityFields,
  receiptToPerishableFields,
  receiptToWriteoffFields,
} from "@/lib/incoming-receipts";
import { createPerishableRejectionRow, normalizePerishableRejectionConfig } from "@/lib/perishable-rejection-document";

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
  const receipts = buildIncomingReceipts({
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
  const receipts = buildIncomingReceipts({ documents: [DOC], batches: [] });
  const sugar = receipts.find((item) => item.productName === "Сахар");
  assert.equal(sugar?.source, "acceptance");
  assert.equal(sugar?.batchId, "");
  assert.equal(sugar?.batchNumber, "B-20261208-001");
});

test("ограничение количества", () => {
  const receipts = buildIncomingReceipts({ documents: [DOC], batches: [], limit: 1 });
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

const FULL_ROW_DOC = {
  id: "doc2",
  templateCode: "incoming_control",
  config: {
    rows: [
      {
        id: "f1",
        deliveryDate: "2026-12-10",
        deliveryHour: "9",
        deliveryMinute: "5",
        productName: "Сливки 33%",
        manufacturer: "Молкомбинат",
        supplier: "ООО Свежее",
        accompanyingDocs: "ТТН 512, декларация",
        batchInfo: "12 шт., партия 44, 08.12.2026",
        expiryDate: "2026-12-14",
        expiryHour: "18",
        expiryMinute: "",
      },
      {
        id: "f2",
        deliveryDate: "2026-12-10",
        productName: "Масло",
        manufacturerSupplier: "Вологда / ООО Масло",
        batchNumber: "M-9",
        productionDate: "2026-12-01",
        batchVolume: "5 кг",
        batchInfo: "что угодно",
      },
    ],
  },
};

test("производитель, время поставки, срок с часом и документы", () => {
  const [cream, butter] = acceptanceDocumentReceipts(FULL_ROW_DOC);
  assert.equal(cream.manufacturer, "Молкомбинат");
  assert.equal(cream.receivedTime, "09:05");
  assert.equal(cream.expiryDate, "2026-12-14");
  assert.equal(cream.expiryTime, "18:00");
  assert.equal(cream.documents, "ТТН 512, декларация");
  // Отдельные поля партии строки — раньше разбора текста.
  assert.equal(butter.batchNumber, "M-9");
  assert.equal(butter.productionDate, "2026-12-01");
  assert.equal(butter.quantity, 5);
  assert.equal(butter.manufacturer, "Вологда / ООО Масло");
});

test("акт списания: дата выработки дд.мм.гггг, количество с единицей", () => {
  const [cream] = acceptanceDocumentReceipts(FULL_ROW_DOC);
  assert.deepEqual(receiptToWriteoffFields(cream), {
    productName: "Сливки 33%",
    batchNumber: "44",
    productionDate: "08.12.2026",
    quantity: "12 шт.",
    supplier: "ООО Свежее",
  });
  assert.equal(formatRuDay(""), "");
  assert.equal(receiptQuantityLabel({ quantity: 0, unit: "kg" }), "");
  assert.equal(receiptQuantityLabel({ quantity: 2.5, unit: "l" }), "2.5 л");
});

test("металлопримеси: сырьё, поставщик (или производитель), кг", () => {
  const [starch] = acceptanceDocumentReceipts(DOC);
  assert.deepEqual(receiptToMetalImpurityFields(starch), {
    materialName: "Крахмал Lyckeby",
    supplierName: "ООО Тара-Сервис",
    consumedQuantityKg: "25",
  });
  assert.equal(receiptToMetalImpurityFields({ ...starch, supplier: "", manufacturer: "Завод" }).supplierName, "Завод");
});

test("скоропорт: строка из поступления, ключ сохраняется нормализатором", () => {
  const [cream] = acceptanceDocumentReceipts(FULL_ROW_DOC);
  const fields = receiptToPerishableFields(cream);
  assert.deepEqual(fields, {
    receiptKey: "acceptance:doc2:f1",
    arrivalDate: "2026-12-10",
    arrivalTime: "09:05",
    productName: "Сливки 33%",
    productionDate: "2026-12-08",
    manufacturer: "Молкомбинат",
    supplier: "ООО Свежее",
    quantity: "12 шт.",
    documentNumber: "ТТН 512, декларация",
    expiryDate: "2026-12-14",
    expiryTime: "18:00",
  });
  const row = createPerishableRejectionRow(fields);
  const normalized = normalizePerishableRejectionConfig({ rows: [row] });
  assert.equal(normalized.rows[0].receiptKey, "acceptance:doc2:f1");
  assert.equal(normalized.rows[0].expiryTime, "18:00");
});

test("дни поступлений — новые сверху, без повторов", () => {
  const receipts = buildIncomingReceipts({ documents: [DOC, FULL_ROW_DOC], batches: [] });
  assert.deepEqual(receiptDays(receipts), ["2026-12-10", "2026-12-08", "2026-12-05"]);
});
