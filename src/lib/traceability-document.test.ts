import assert from "node:assert/strict";
import test from "node:test";

import {
  TRACEABILITY_IMPORT_COLUMNS,
  TRACEABILITY_IMPORT_LEGACY_COLUMN_COUNT,
  createTraceabilityRow,
  normalizeTraceabilityDocumentConfig,
  normalizeTraceabilityRow,
  validateTraceabilityRow,
} from "@/lib/traceability-document";

test("номер партии выпуска сохраняется в блоке «Выпущено цехом»", () => {
  const row = normalizeTraceabilityRow({
    id: "row-1",
    date: "2026-12-01",
    incoming: { rawMaterialName: "Клубника", batchNumber: "011011", packagingDate: "2026-09-06", quantityKg: 136 },
    outgoing: { productName: "Конфитюр", batchNumber: " В-1201 ", quantityPacksPieces: 800 },
  });
  assert.equal(row.incoming.batchNumber, "011011");
  assert.equal(row.outgoing.batchNumber, "В-1201");
});

test("старые строки без номера партии выпуска читаются с пустым номером", () => {
  const config = normalizeTraceabilityDocumentConfig({
    rows: [
      {
        id: "row-1",
        date: "2026-12-01",
        incoming: { rawMaterialName: "Клубника", batchNumber: "011011", packagingDate: "2026-09-06", quantityKg: 136 },
        outgoing: { productName: "Конфитюр", quantityPacksPieces: 800 },
      },
    ],
  });
  assert.equal(config.rows[0].outgoing.batchNumber, "");
  assert.deepEqual(validateTraceabilityRow(config.rows[0]), []);
});

test("плоская строка: её batchNumber — партия сырья, не выпуска", () => {
  const row = normalizeTraceabilityRow({
    id: "row-1",
    date: "2026-12-01",
    rawMaterialName: "Клубника",
    batchNumber: "011011",
    packagingDate: "2026-09-06",
    quantityKg: 136,
    productName: "Конфитюр",
    quantityPacksPieces: 800,
  });
  assert.equal(row.incoming.batchNumber, "011011");
  assert.equal(row.outgoing.batchNumber, "");
});

test("createTraceabilityRow принимает неполный блок выпуска", () => {
  const row = createTraceabilityRow({ outgoing: { productName: "Конфитюр" } });
  assert.equal(row.outgoing.productName, "Конфитюр");
  assert.equal(row.outgoing.batchNumber, "");
  assert.equal(row.outgoing.quantityPacksPieces, null);
});

test("импорт: новая колонка в конце, старые файлы без неё принимаются", () => {
  assert.equal(TRACEABILITY_IMPORT_COLUMNS[TRACEABILITY_IMPORT_COLUMNS.length - 1], "Номер партии выпуска");
  assert.equal(TRACEABILITY_IMPORT_LEGACY_COLUMN_COUNT, 8);
  assert.equal(TRACEABILITY_IMPORT_COLUMNS[7], "T °C продукта после шоковой заморозки");
});
