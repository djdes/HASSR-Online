import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { planCellFill } from "./journal-cell-fill";

/**
 * Действие помощника «Заполнить ячейки журнала» (чат, MCP, публичный API),
 * 2026-11-26: режимы status / auto / data перезаписывали уже заполненные
 * ячейки целиком — вместе с подписью сотрудника по QR и допуском
 * ответственного. Штатное автозаполнение заполняет только пустые.
 */
const QR_MARK = {
  confirmations: { temperature: true, infection: true, respiratorySkin: true },
  confirmedAt: "08:05",
  source: "qr",
  verification: { result: "admitted", byUserId: "k1", byName: "Петрова Ольга", byTitle: null, at: "08:20", method: "qr" },
  editedById: "k1",
  editedByName: "Петрова Ольга",
};
const NEXT = { status: "sick_leave", temperatureAbove37: null };

test("по умолчанию — только пустые ячейки", () => {
  assert.deepEqual(planCellFill({ existing: undefined, next: NEXT, overwrite: false }), { action: "write", data: NEXT });
  assert.deepEqual(planCellFill({ existing: null, next: NEXT, overwrite: false }), { action: "write", data: NEXT });
  // Заготовка строки — пустая ячейка; служебный ключ в запись не переносится.
  assert.deepEqual(planCellFill({ existing: { _autoSeeded: true }, next: NEXT, overwrite: false }), { action: "write", data: NEXT });
  assert.deepEqual(planCellFill({ existing: { status: "healthy", temperatureAbove37: false }, next: NEXT, overwrite: false }), {
    action: "skip",
  });
  assert.deepEqual(planCellFill({ existing: { status: "healthy", ...QR_MARK }, next: NEXT, overwrite: false }), { action: "skip" });
});

test("очищенная ячейка (все значения пустые) — пустая", () => {
  assert.deepEqual(planCellFill({ existing: { signed: null, measures: null }, next: { signed: true }, overwrite: false }), {
    action: "write",
    data: { signed: true },
  });
  assert.deepEqual(planCellFill({ existing: { status: null, temperatureAbove37: null, note: "" }, next: NEXT, overwrite: false }), {
    action: "write",
    data: NEXT,
  });
  assert.deepEqual(planCellFill({ existing: { signed: false, measures: null }, next: { signed: true }, overwrite: false }), { action: "skip" });
});

test("с перезаписью: значения заменяются, отметка человека остаётся", () => {
  const plan = planCellFill({ existing: { status: "healthy", temperatureAbove37: false, ...QR_MARK, note: "x" }, next: NEXT, overwrite: true });
  assert.deepEqual(plan, { action: "write", data: { status: "sick_leave", temperatureAbove37: null, ...QR_MARK, note: "x" } });
});

test("ключи отметки человека помощник не пишет — ни поверх, ни в пустую ячейку", () => {
  const forged = { ...NEXT, confirmedAt: "07:00", source: "ai", editedById: "x", editedByName: "Бот", verification: "admitted" };
  assert.deepEqual(planCellFill({ existing: undefined, next: forged, overwrite: false }), { action: "write", data: NEXT });
  const plan = planCellFill({ existing: { status: "healthy", ...QR_MARK }, next: forged, overwrite: true });
  assert.deepEqual(plan, { action: "write", data: { ...QR_MARK, ...NEXT } });
});

test("действие помощника планирует каждую ячейку через planCellFill и знает флаг overwrite", () => {
  const source = readFileSync(new URL("./ai-assistant/actions.ts", import.meta.url), "utf8");
  assert.match(source, /overwrite: z\s*\.boolean\(\)\s*\.optional\(\)/);
  const execute = source.slice(source.indexOf("async function executeFillCells("));
  assert.match(execute, /planCellFill\(\{/);
  assert.match(execute, /journalDocumentEntry\.findMany\(/);
});
