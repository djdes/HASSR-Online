import assert from "node:assert/strict";
import test from "node:test";

import { createFinishedProductRow } from "@/lib/finished-product-document";
import { buildPastedFinishedProductRows, parseFinishedProductClipboardRow } from "@/lib/finished-product-row-paste";

const cutlet = createFinishedProductRow({
  id: "row-1",
  productionDateTime: "2026-12-10 11:20",
  rejectionTime: "2026-12-10 11:25",
  releasePermissionTime: "2026-12-10 11:30",
  courierTransferTime: "2026-12-10 12:00",
  productName: "Котлета по-киевски",
  organoleptic: "Отлично",
  productTemp: "85",
  responsiblePerson: "Иванов И. И.",
  inspectorName: "Петров П. П.",
  portionWeight: "150",
  note: "Партия для банкета",
  signatures: [{ userId: "u1", name: "Петров", role: "chair", signedAt: "2026-12-10T08:30:00Z", method: "session", grade: "Отлично" }],
  custom: { "custom:a": "Линия 2" },
  sourceRowKey: "task-1",
});

const offsets = { rejectionAfterProductionMinutes: 5, releaseAfterRejectionMinutes: 10 };

test("из буфера: без подписей комиссии и связи с задачей, свои колонки остаются", () => {
  const parsed = parseFinishedProductClipboardRow(JSON.parse(JSON.stringify(cutlet)));
  assert.ok(parsed);
  assert.equal(parsed.signatures, undefined);
  assert.equal(parsed.sourceRowKey, undefined);
  assert.deepEqual(parsed.custom, { "custom:a": "Линия 2" });
  assert.equal(parseFinishedProductClipboardRow(undefined), null);
});

test("вставка: изготовление из окна, бракераж и разрешение — сдвигами документа; новая проверка", () => {
  const [row] = buildPastedFinishedProductRows({
    source: [cutlet],
    edits: [{ index: 0, productionTime: "9:50", portionWeight: "160" }],
    date: "2026-12-17",
    offsets,
  });
  assert.notEqual(row.id, cutlet.id);
  assert.equal(row.productName, "Котлета по-киевски");
  assert.equal(row.organoleptic, "Отлично");
  assert.equal(row.productTemp, "85");
  assert.equal(row.inspectorName, "Петров П. П.");
  assert.equal(row.productionDateTime, "2026-12-17 09:50");
  assert.equal(row.rejectionTime, "2026-12-17 09:55");
  assert.equal(row.releasePermissionTime, "2026-12-17 10:05");
  assert.equal(row.courierTransferTime, "");
  assert.equal(row.portionWeight, "160");
  assert.equal(row.note, "");
  assert.equal(row.signatures, undefined);
  assert.equal(row.sourceRowKey, undefined);
});

test("запрет реализации остаётся без времени разрешения", () => {
  const [row] = buildPastedFinishedProductRows({
    source: [{ ...cutlet, releaseAllowed: "no" }],
    edits: [{ index: 0, productionTime: "23:58", portionWeight: "" }],
    date: "2026-12-17",
    offsets,
  });
  assert.equal(row.rejectionTime, "2026-12-18 00:03");
  assert.equal(row.releasePermissionTime, "");
  assert.equal(row.releaseAllowed, "no");
});
