import assert from "node:assert/strict";
import test from "node:test";

import { createIntensiveCoolingRow } from "@/lib/intensive-cooling-document";
import { buildPastedIntensiveCoolingRows, parseIntensiveCoolingClipboardRow } from "@/lib/intensive-cooling-row-paste";

const soup = createIntensiveCoolingRow({
  id: "row-1",
  productionDate: "2026-12-10",
  productionHour: "11",
  productionMinute: "30",
  dishName: "Борщ",
  startTemperature: "65",
  endTemperature: "4",
  correctiveAction: "Нет",
  comment: "Шкаф шоковой заморозки",
  responsibleTitle: "Повар",
  responsibleUserId: "user-1",
  sourceRowKey: "task-1",
  history: [{ at: "2026-12-10T10:00:00Z", by: null, byName: null, prev: { productionDate: "", productionHour: "", productionMinute: "", dishName: "", startTemperature: "", endTemperature: "", correctiveAction: "", comment: "", responsibleTitle: "", responsibleUserId: "" } }],
});

const fallback = { responsibleTitle: "Управляющий", responsibleUserId: "user-9" };

test("из буфера: без истории правок и связи с задачей", () => {
  const parsed = parseIntensiveCoolingClipboardRow(JSON.parse(JSON.stringify(soup)));
  assert.ok(parsed);
  assert.equal(parsed.dishName, "Борщ");
  assert.equal(parsed.sourceRowKey, undefined);
  assert.equal(parsed.history, undefined);
  assert.equal(parseIntensiveCoolingClipboardRow([soup]), null);
});

test("вставка: блюдо и контролёр из копии, дата, время и температуры — из окна; строка новая", () => {
  const [row] = buildPastedIntensiveCoolingRows({
    source: [soup],
    edits: [{ index: 0, time: "9:15", startTemperature: "68 °C", endTemperature: "5" }],
    date: "2026-12-17",
    employeeIds: new Set(["user-1"]),
    fallbackResponsible: fallback,
  });
  assert.notEqual(row.id, soup.id);
  assert.equal(row.productionDate, "2026-12-17");
  assert.equal(row.productionHour, "09");
  assert.equal(row.productionMinute, "15");
  assert.equal(row.dishName, "Борщ");
  assert.equal(row.startTemperature, "68");
  assert.equal(row.endTemperature, "5");
  assert.equal(row.correctiveAction, "Нет");
  assert.equal(row.comment, "Шкаф шоковой заморозки");
  assert.equal(row.responsibleUserId, "user-1");
  assert.equal(row.sourceRowKey, undefined);
  assert.equal(row.history, undefined);
});

test("уволенный контролёр — на ответственного документа; пустое время — без часа", () => {
  const [row] = buildPastedIntensiveCoolingRows({
    source: [soup],
    edits: [{ index: 0, time: "", startTemperature: "", endTemperature: "" }],
    date: "2026-12-17",
    employeeIds: new Set(["user-9"]),
    fallbackResponsible: fallback,
  });
  assert.equal(row.responsibleUserId, "user-9");
  assert.equal(row.responsibleTitle, "Управляющий");
  assert.equal(row.productionHour, "");
  assert.equal(row.productionMinute, "");
});
