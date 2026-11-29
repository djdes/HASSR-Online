import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hygieneStatusCell, hygieneTemperatureCell } from "./hygiene-cell-edit";
import { normalizeHygieneEntryData } from "./hygiene-document";

/**
 * Гигиенический журнал старой формы, 2026-11-26: клик по статусу или по
 * температуре, покраска и меню в таблице сайта собирали ячейку заново из
 * статуса и T° — подписи сотрудника по QR и допуск ответственного
 * пропадали.
 */
const QR = {
  confirmations: { temperature: true, infection: true, respiratorySkin: true },
  confirmedAt: "08:05",
  source: "qr",
  verification: { result: "admitted", byUserId: "k1", byName: "Петрова Ольга", byTitle: null, at: "08:20", method: "qr" },
  editedById: "k1",
  editedByName: "Петрова Ольга",
};
const MARKED = normalizeHygieneEntryData({ status: "healthy", temperatureAbove37: false, ...QR });

test("статус ячейки: отметка по QR и допуск остаются", () => {
  assert.deepEqual(hygieneStatusCell(MARKED, "day_off"), { status: "day_off", temperatureAbove37: null, ...QR });
  assert.deepEqual(hygieneStatusCell(MARKED, "healthy"), { status: "healthy", temperatureAbove37: false, ...QR });
});

test("статус ячейки: как раньше без отметки QR, «Очистить» — пустая ячейка", () => {
  assert.deepEqual(hygieneStatusCell(undefined, "healthy"), { status: "healthy", temperatureAbove37: false });
  assert.deepEqual(hygieneStatusCell({ status: "healthy", temperatureAbove37: true }, "healthy"), {
    status: "healthy",
    temperatureAbove37: true,
  });
  assert.deepEqual(hygieneStatusCell({ status: "healthy", temperatureAbove37: true }, "sick_leave"), {
    status: "sick_leave",
    temperatureAbove37: null,
  });
  assert.deepEqual(hygieneStatusCell(MARKED, null), {});
});

test("температура ячейки: статус дня и отметка по QR остаются", () => {
  assert.deepEqual(hygieneTemperatureCell(MARKED, true), { status: "healthy", temperatureAbove37: true, ...QR });
  assert.deepEqual(hygieneTemperatureCell({ status: "vacation", temperatureAbove37: null }, false), {
    status: "vacation",
    temperatureAbove37: false,
  });
  assert.deepEqual(hygieneTemperatureCell(undefined, true), { status: "healthy", temperatureAbove37: true });
});

test("таблица сайта строит ячейку через hygieneStatusCell / hygieneTemperatureCell", () => {
  const source = readFileSync(new URL("../components/journals/hygiene-document-client.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /function buildEntryForStatus\(/);
  assert.equal((source.match(/hygieneStatusCell\(/g) ?? []).length, 3, "клик, покраска, меню");
  assert.equal((source.match(/hygieneTemperatureCell\(/g) ?? []).length, 3, "клик, покраска, меню");
  // Без статуса и T° ячейку из объекта-литерала больше не собираем.
  assert.doesNotMatch(source, /status: current\.status \?\? "healthy",/);
});
