import assert from "node:assert/strict";
import test from "node:test";

import { createAcceptanceRow } from "@/lib/acceptance-document";
import { acceptancePasteValues, buildPastedAcceptanceRows } from "@/lib/acceptance-row-paste";

const delivered = createAcceptanceRow({
  id: "row-1",
  deliveryDate: "2026-12-01",
  deliveryHour: "08",
  deliveryMinute: "15",
  productName: "Молоко 3,2%",
  manufacturer: "Молочный завод",
  supplier: "ООО Поставка",
  manufacturerSupplier: "Молочный завод / ООО Поставка",
  accompanyingDocs: "ТТН 115",
  batchVolume: "20 л",
  batchNumber: "A-17",
  productionDate: "2026-11-30",
  batchInfo: "20 л, партия A-17, дата пр-ва 30.11.2026",
  shelfLifeDate: "2026-12-10",
  productTemperature: "+4",
  acceptanceDecision: "accept",
  documentCompliance: "Соответствует",
  responsibleTitle: "Кладовщик",
  responsibleUserId: "user-1",
  responsibleName: "Иванов И. И.",
  mercuryVsdUuid: "vsd-uuid",
  mercuryVsdNumber: "123",
  batchId: "batch-1",
  batchCode: "B-1",
  supplyDocumentId: "supply-1",
  supplyDocumentLine: "1",
});

const fallback = { responsibleTitle: "Управляющий", responsibleUserId: "user-9" };

test("окно вставки предлагает поменять партию, даты, ТТН и температуру", () => {
  assert.deepEqual(acceptancePasteValues(delivered, "product"), {
    batchNumber: "A-17",
    productionDate: "2026-11-30",
    expiryDate: "2026-12-10",
    accompanyingDocs: "ТТН 115",
    productTemperature: "+4",
  });
  assert.deepEqual(acceptancePasteValues(delivered, "raw"), { expiryDate: "2026-12-10" });
});

test("вставка: новая поставка с новой партией, товар и проверка — как в копии", () => {
  const [row] = buildPastedAcceptanceRows({
    source: [delivered],
    edits: [{ index: 0, values: { batchNumber: "A-18", productionDate: "2026-12-15", expiryDate: "2026-12-25", accompanyingDocs: "ТТН 130", productTemperature: "+3" } }],
    variant: "product",
    deliveryDate: "2026-12-16",
    deliveryHour: "09",
    deliveryMinute: "40",
    userIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.notEqual(row.id, delivered.id);
  assert.equal(row.deliveryDate, "2026-12-16");
  assert.equal(row.deliveryHour, "09");
  assert.equal(row.deliveryMinute, "40");
  assert.equal(row.productName, "Молоко 3,2%");
  assert.equal(row.manufacturerSupplier, "Молочный завод / ООО Поставка");
  assert.equal(row.acceptanceDecision, "accept");
  assert.equal(row.documentCompliance, "Соответствует");
  assert.equal(row.batchNumber, "A-18");
  assert.equal(row.batchVolume, "20 л");
  assert.equal(row.productionDate, "2026-12-15");
  assert.equal(row.batchInfo, "20 л, партия A-18, дата пр-ва 15.12.2026");
  assert.equal(row.shelfLifeDate, "2026-12-25");
  assert.equal(row.expiryDate, "2026-12-25");
  assert.equal(row.accompanyingDocs, "ТТН 130");
  assert.equal(row.productTemperature, "+3");
  assert.equal(row.responsibleUserId, "user-1");
  assert.equal(row.responsibleName, "Иванов И. И.");
});

test("ссылки на источник (Меркурий, партия склада, ЭДО) у копии не переносятся", () => {
  const [row] = buildPastedAcceptanceRows({
    source: [delivered],
    edits: [{ index: 0, values: {} }],
    variant: "product",
    deliveryDate: "2026-12-16",
    deliveryHour: "09",
    deliveryMinute: "40",
    userIds: new Set(),
    fallbackResponsible: fallback,
  });
  for (const key of ["mercuryVsdUuid", "mercuryVsdNumber", "batchId", "batchCode", "supplyDocumentId", "supplyDocumentLine"] as const) {
    assert.equal(row[key], undefined, key);
  }
  // Не тронутые в окне поля — как в копии.
  assert.equal(row.batchNumber, "A-17");
  assert.equal(row.shelfLifeDate, "2026-12-10");
});

test("сырьё (старый бланк): меняется только срок, партии не появляются", () => {
  const raw = createAcceptanceRow({ id: "raw-1", productName: "Мука", expiryDate: "2027-01-01", expiryHour: "12", note: "—", responsibleUserId: "user-1", responsibleTitle: "Повар" });
  const [row] = buildPastedAcceptanceRows({
    source: [raw],
    edits: [{ index: 0, values: { expiryDate: "2027-02-01" } }],
    variant: "raw",
    deliveryDate: "2026-12-16",
    deliveryHour: "10",
    deliveryMinute: "05",
    userIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.equal(row.expiryDate, "2027-02-01");
  assert.equal(row.shelfLifeDate, "2027-02-01");
  assert.equal(row.expiryHour, "12");
  assert.equal(row.batchNumber, undefined);
  assert.equal(row.note, "—");
});

test("ответственный не из этого документа заменяется ответственным по умолчанию", () => {
  const [row] = buildPastedAcceptanceRows({
    source: [delivered],
    edits: [{ index: 0, values: {} }],
    variant: "product",
    deliveryDate: "2026-12-16",
    deliveryHour: "09",
    deliveryMinute: "40",
    userIds: new Set(["user-9"]),
    fallbackResponsible: fallback,
  });
  assert.equal(row.responsibleUserId, "user-9");
  assert.equal(row.responsibleTitle, "Управляющий");
  assert.equal(row.responsibleName, undefined);
});

test("убранные из окна строки и несуществующие индексы не вставляются", () => {
  const rows = buildPastedAcceptanceRows({
    source: [delivered],
    edits: [{ index: 3, values: {} }],
    variant: "product",
    deliveryDate: "2026-12-16",
    deliveryHour: "09",
    deliveryMinute: "40",
    userIds: new Set(),
    fallbackResponsible: fallback,
  });
  assert.deepEqual(rows, []);
});
