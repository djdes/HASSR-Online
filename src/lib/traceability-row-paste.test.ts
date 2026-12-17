import assert from "node:assert/strict";
import test from "node:test";

import { createTraceabilityRow } from "@/lib/traceability-document";
import { buildPastedTraceabilityRows } from "@/lib/traceability-row-paste";

const strawberry = createTraceabilityRow({
  id: "row-1",
  date: "2026-12-01",
  incoming: { rawMaterialName: "Клубника пром", batchNumber: "011011", packagingDate: "2026-09-06", quantityPieces: null, quantityKg: 136, batchId: "batch-strawberry" },
  outgoing: { productName: "Конфитюр «Клубника» ПРН", quantityPacksPieces: 400, quantityPacksKg: null, shockTemp: -18 },
  responsibleRole: "Технолог",
  responsibleEmployeeId: "user-1",
  responsibleEmployee: "Иванова А. А.",
});
const sugar = createTraceabilityRow({
  id: "row-2",
  date: "2026-12-01",
  incoming: { rawMaterialName: "Сахар-песок", batchNumber: "012710", packagingDate: "2026-10-26", quantityPieces: null, quantityKg: 250, batchId: "batch-sugar" },
  outgoing: { productName: "Конфитюр «Клубника» ПРН", quantityPacksPieces: 400, quantityPacksKg: null, shockTemp: null },
  responsibleRole: "Технолог",
  responsibleEmployeeId: "user-1",
  responsibleEmployee: "Иванова А. А.",
});

const fallback = { responsibleRole: "Управляющий", responsibleEmployeeId: "user-9", responsibleEmployee: "Петров П. П." };

test("вставка: новая строка с датой из окна и новыми партиями, остальное — как в копии", () => {
  const [row] = buildPastedTraceabilityRows({
    source: [strawberry, sugar],
    edits: [{ index: 0, batchNumber: " 011099 ", packagingDate: "2026-12-10" }],
    date: "2026-12-16",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.notEqual(row.id, strawberry.id);
  assert.equal(row.date, "2026-12-16");
  assert.equal(row.incoming.rawMaterialName, "Клубника пром");
  assert.equal(row.incoming.batchNumber, "011099");
  assert.equal(row.incoming.packagingDate, "2026-12-10");
  assert.equal(row.incoming.quantityKg, 136);
  assert.equal(row.incoming.quantityPieces, null);
  assert.deepEqual(row.outgoing, strawberry.outgoing);
  assert.equal(row.responsibleEmployeeId, "user-1");
  assert.equal(row.responsibleEmployee, "Иванова А. А.");
  assert.equal(row.responsibleRole, "Технолог");
});

test("связь с партией склада остаётся только при том же номере партии", () => {
  const rows = buildPastedTraceabilityRows({
    source: [strawberry, sugar],
    edits: [
      { index: 0, batchNumber: "011099", packagingDate: "2026-12-10" },
      { index: 1, batchNumber: "012710", packagingDate: "2026-10-26" },
    ],
    date: "2026-12-16",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.equal(rows[0].incoming.batchId, undefined);
  assert.equal(rows[1].incoming.batchId, "batch-sugar");
});

test("порядок и состав — как в окне: убранная строка не вставляется", () => {
  const rows = buildPastedTraceabilityRows({
    source: [strawberry, sugar],
    edits: [{ index: 1, batchNumber: "1", packagingDate: "2026-12-01" }, { index: 7, batchNumber: "x", packagingDate: "2026-12-01" }],
    date: "2026-12-16",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].incoming.rawMaterialName, "Сахар-песок");
});

test("каждая вставка — новые id, даже из одной копии дважды", () => {
  const input = {
    source: [strawberry],
    edits: [{ index: 0, batchNumber: "1", packagingDate: "2026-12-01" }],
    date: "2026-12-16",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  };
  const first = buildPastedTraceabilityRows(input)[0];
  const second = buildPastedTraceabilityRows(input)[0];
  assert.notEqual(first.id, second.id);
});

test("ответственный не из этого документа заменяется ответственным по умолчанию", () => {
  const [row] = buildPastedTraceabilityRows({
    source: [strawberry],
    edits: [{ index: 0, batchNumber: "1", packagingDate: "2026-12-01" }],
    date: "2026-12-16",
    employeeIds: new Set(["user-9"]),
    fallbackResponsible: fallback,
  });
  assert.equal(row.responsibleEmployeeId, "user-9");
  assert.equal(row.responsibleEmployee, "Петров П. П.");
  assert.equal(row.responsibleRole, "Управляющий");
});

test("ответственный, вписанный текстом (без id), переносится как есть", () => {
  const manual = createTraceabilityRow({ ...strawberry, id: "row-3", responsibleEmployeeId: null, responsibleEmployee: "Сидоров" });
  const [row] = buildPastedTraceabilityRows({
    source: [manual],
    edits: [{ index: 0, batchNumber: "1", packagingDate: "2026-12-01" }],
    date: "2026-12-16",
    employeeIds: new Set(),
    fallbackResponsible: fallback,
  });
  assert.equal(row.responsibleEmployeeId, null);
  assert.equal(row.responsibleEmployee, "Сидоров");
});

test("номер партии выпуска: из окна, если передан; иначе — как в копии", () => {
  const withOutputBatch = createTraceabilityRow({
    ...strawberry,
    id: "row-4",
    outgoing: { ...strawberry.outgoing, batchNumber: "В-1201" },
  });
  const [edited, kept] = buildPastedTraceabilityRows({
    source: [withOutputBatch],
    edits: [
      { index: 0, batchNumber: "1", packagingDate: "2026-12-01", outgoingBatchNumber: " В-1216 " },
      { index: 0, batchNumber: "2", packagingDate: "2026-12-01" },
    ],
    date: "2026-12-16",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.equal(edited.outgoing.batchNumber, "В-1216");
  assert.equal(edited.outgoing.productName, "Конфитюр «Клубника» ПРН");
  assert.equal(kept.outgoing.batchNumber, "В-1201");
});
