/**
 * «Заполнить» в журнале холодильников: строка, которую завёл сотрудник по
 * QR или задача TasksFlow, остаётся за ним.
 *
 * Запуск: node --import tsx --test src/lib/cold-equipment-autofill-apply.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  buildColdEquipmentAutoFillUpdate,
  buildColdEquipmentDayAutoFillUpdate,
} from "@/lib/cold-equipment-autofill-apply";
import { normalizeColdEquipmentDocumentConfig } from "@/lib/cold-equipment-document";

const config = normalizeColdEquipmentDocumentConfig({
  equipment: [
    { id: "f1", name: "Холодильник 1", min: 2, max: 6 },
    { id: "f2", name: "Холодильник 2", min: 2, max: 6 },
  ],
});
const PHOTO = "/uploads/readings/0123456789abcdef0123456789abcdef.jpg";
const base = { config, dateKey: "2026-11-20", responsibleUserId: "chef", responsibleTitle: "Шеф-повар" };

test("строка сотрудника по QR: пустую клетку дописываем, владельца и должность не трогаем", () => {
  const update = buildColdEquipmentAutoFillUpdate({
    ...base,
    existing: {
      id: "e1",
      employeeId: "cook",
      data: { responsibleTitle: null, temperatures: { f1: 4.2 }, readingPhotos: { f1: PHOTO } },
    },
  });
  assert.ok(update);
  assert.deepEqual(Object.keys(update.data), ["data"], "employeeId не пишем");
  assert.equal(update.where.id, "e1");
  assert.equal(update.data.data.temperatures.f1, 4.2, "замер сотрудника остался");
  assert.equal(typeof update.data.data.temperatures.f2, "number", "пустую клетку дописали");
  assert.deepEqual(update.data.data.readingPhotos, { f1: PHOTO });
  assert.equal(update.data.data.responsibleTitle, null, "должность документа в чужую строку не пишем");
});

test("заполненную строку сотрудника не пишем вовсе", () => {
  const update = buildColdEquipmentAutoFillUpdate({
    ...base,
    existing: { id: "e1", employeeId: "cook", data: { responsibleTitle: null, temperatures: { f1: 4, f2: 5 } } },
  });
  assert.equal(update, null);
});

test("строка ответственного: пустая должность дописывается, как раньше", () => {
  const update = buildColdEquipmentAutoFillUpdate({
    ...base,
    existing: { id: "e1", employeeId: "chef", data: { responsibleTitle: null, temperatures: { f1: 4 } } },
  });
  assert.ok(update);
  assert.equal(update.data.data.responsibleTitle, "Шеф-повар");
});

test("действие apply_auto_fill берёт обновление из хелпера и не трогает employeeId", () => {
  const route = readFileSync(
    path.join(process.cwd(), "src/app/api/journal-documents/[id]/cold-equipment/route.ts"),
    "utf8"
  );
  assert.match(route, /buildColdEquipmentDayAutoFillUpdate\(/);
  assert.doesNotMatch(route, /employeeId:\s*responsibleUserId,\s*\n\s*data: merged/);
});

test("несколько строк за день: дописываем строку ответственного и только клетки, пустые у всех", () => {
  const update = buildColdEquipmentDayAutoFillUpdate({
    ...base,
    dayEntries: [
      { id: "seed", employeeId: "cook", data: { _autoSeeded: true } },
      { id: "e2", employeeId: "chef", data: { responsibleTitle: null, temperatures: {} } },
      { id: "e3", employeeId: "waiter", data: { responsibleTitle: null, temperatures: { f1: 3.5 } } },
    ],
  });
  assert.ok(update);
  assert.equal(update.where.id, "e2", "пишем в строку ответственного");
  assert.equal(update.data.data.temperatures.f1, null, "замер коллеги не перекрываем выдумкой");
  assert.equal(typeof update.data.data.temperatures.f2, "number");
});

test("несколько строк за день: отметка «обсл» коллеги тоже занимает клетку", () => {
  const update = buildColdEquipmentDayAutoFillUpdate({
    ...base,
    dayEntries: [
      { id: "e1", employeeId: "cook", data: { responsibleTitle: null, temperatures: { f1: 4 } } },
      { id: "e2", employeeId: "waiter", data: { responsibleTitle: null, temperatures: {}, statuses: { f2: "service" } } },
    ],
  });
  assert.equal(update, null, "день уже закрыт двумя строками");
});

test("журнал холодильников не отвечает 409 на несколько строк за день", () => {
  const route = readFileSync(
    path.join(process.cwd(), "src/app/api/journal-documents/[id]/cold-equipment/route.ts"),
    "utf8"
  );
  assert.doesNotMatch(route, /дублирующиеся строки|status: 409/);
});
