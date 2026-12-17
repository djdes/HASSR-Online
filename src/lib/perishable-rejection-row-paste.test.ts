import assert from "node:assert/strict";
import test from "node:test";

import { createPerishableRejectionRow } from "@/lib/perishable-rejection-document";
import {
  buildPastedPerishableRejectionRows,
  parsePerishableRejectionClipboardRow,
} from "@/lib/perishable-rejection-row-paste";

const milk = createPerishableRejectionRow({
  id: "row-1",
  arrivalDate: "2026-12-10",
  arrivalTime: "08:15",
  productName: "Молоко 3,2%",
  productionDate: "2026-12-09",
  manufacturer: "АО Молокозавод",
  supplier: "ООО Свежее",
  packaging: "Пакет 1 л",
  quantity: "20 л",
  documentNumber: "УПД-101",
  organolepticResult: "compliant",
  storageCondition: "2_6",
  expiryDate: "2026-12-14",
  expiryTime: "18:00",
  actualSaleDate: "2026-12-12",
  actualSaleTime: "13:00",
  responsiblePerson: "Иванова А. А., Технолог",
  note: "",
  signatures: [{ userId: "u1", name: "Петров", role: "chair", signedAt: "2026-12-10T08:30:00Z", method: "session", grade: "compliant" }],
  sourceRowKey: "task-1",
  receiptKey: "receipt-1",
});

test("из буфера: без подписей, связи с задачей и с поступлением", () => {
  const parsed = parsePerishableRejectionClipboardRow(JSON.parse(JSON.stringify(milk)));
  assert.ok(parsed);
  assert.equal(parsed.signatures, undefined);
  assert.equal(parsed.sourceRowKey, undefined);
  assert.equal(parsed.receiptKey, undefined);
  assert.equal(parsed.storageCondition, "2_6");
  assert.equal(parsePerishableRejectionClipboardRow([]), null);
});

test("вставка: поставка из копии, даты, количество и документ — из окна, время поступления — переданное", () => {
  const [row] = buildPastedPerishableRejectionRows({
    source: [milk],
    edits: [{ index: 0, productionDate: "2026-12-16", expiryDate: "2026-12-20", quantity: "25 л", documentNumber: "УПД-140" }],
    date: "2026-12-17",
    arrivalTime: "09:40",
  });
  assert.notEqual(row.id, milk.id);
  assert.equal(row.arrivalDate, "2026-12-17");
  assert.equal(row.arrivalTime, "09:40");
  assert.equal(row.productName, "Молоко 3,2%");
  assert.equal(row.manufacturer, "АО Молокозавод");
  assert.equal(row.supplier, "ООО Свежее");
  assert.equal(row.packaging, "Пакет 1 л");
  assert.equal(row.productionDate, "2026-12-16");
  assert.equal(row.expiryDate, "2026-12-20");
  assert.equal(row.expiryTime, "18:00");
  assert.equal(row.quantity, "25 л");
  assert.equal(row.documentNumber, "УПД-140");
  assert.equal(row.responsiblePerson, "Иванова А. А., Технолог");
  assert.equal(row.actualSaleDate, "");
  assert.equal(row.actualSaleTime, "");
  assert.equal(row.signatures, undefined);
  assert.equal(row.sourceRowKey, undefined);
  assert.equal(row.receiptKey, undefined);
});

test("дата не в формате дня — пусто, а не мусор", () => {
  const [row] = buildPastedPerishableRejectionRows({
    source: [milk],
    edits: [{ index: 0, productionDate: "вчера", expiryDate: "", quantity: "", documentNumber: "" }],
    date: "2026-12-17",
    arrivalTime: "09:40",
  });
  assert.equal(row.productionDate, "");
  assert.equal(row.expiryDate, "");
});
