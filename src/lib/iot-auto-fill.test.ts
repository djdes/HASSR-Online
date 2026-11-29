/**
 * Легаси-сбор Tuya (`/api/tuya/collect`): показание датчика ложится в
 * строку руководителя, не стирая того, что в ней уже есть.
 *
 * Запуск: node --import tsx --test src/lib/iot-auto-fill.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";

import { mergeIotClimateReading, mergeIotColdEquipmentReading } from "@/lib/iot-auto-fill";

const PHOTO = "/uploads/readings/0123456789abcdef0123456789abcdef.jpg";

test("холодильник: ручной замер, фото и комментарий остаются", () => {
  const existing = {
    responsibleTitle: "Шеф-повар",
    temperatures: { f1: 3.5, f2: null },
    readingPhotos: { f1: PHOTO },
    corrections: { f1: "переложили продукты" },
  };
  const next = mergeIotColdEquipmentReading(existing, ["f1", "f2"], 7.1);
  assert.ok(next);
  assert.deepEqual(next.temperatures, { f1: 3.5, f2: 7.1 });
  assert.deepEqual(next.readingPhotos, { f1: PHOTO });
  assert.deepEqual(next.corrections, { f1: "переложили продукты" });
  assert.equal(next.responsibleTitle, "Шеф-повар");
});

test("холодильник: всё уже заполнено — запись не нужна", () => {
  assert.equal(
    mergeIotColdEquipmentReading({ temperatures: { f1: 3.5 } }, ["f1"], 7.1),
    null
  );
});

test("холодильник: «обсл»/«рем» датчик не перекрывает", () => {
  assert.equal(
    mergeIotColdEquipmentReading(
      { temperatures: { f1: null }, statuses: { f1: "repair" } },
      ["f1"],
      7.1
    ),
    null
  );
});

test("холодильник: новой строки нет — создаём с показанием, без служебного сида", () => {
  assert.deepEqual(mergeIotColdEquipmentReading(null, ["f1"], 4), {
    responsibleTitle: null,
    temperatures: { f1: 4 },
  });
  assert.deepEqual(mergeIotColdEquipmentReading({ _autoSeeded: true }, ["f1"], 4), {
    responsibleTitle: null,
    temperatures: { f1: 4 },
  });
});

test("климат: ручная температура слота остаётся, пустая влажность дописывается", () => {
  const existing = {
    responsibleTitle: null,
    measurements: { room1: { "10:00": { temperature: 21, humidity: null } } },
    note: "проветрили",
  };
  const next = mergeIotClimateReading(
    existing,
    [{ roomId: "room1", temperature: 25, humidity: 60 }],
    "10:00"
  );
  assert.ok(next);
  assert.deepEqual(next.measurements, {
    room1: { "10:00": { temperature: 21, humidity: 60 } },
  });
  assert.equal(next.note, "проветрили");
});
