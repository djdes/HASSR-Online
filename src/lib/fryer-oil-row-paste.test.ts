import assert from "node:assert/strict";
import test from "node:test";

import { normalizeFryerOilEntryData } from "@/lib/fryer-oil-document";
import { buildPastedFryerOilEntries, parseFryerOilClipboardRow } from "@/lib/fryer-oil-row-paste";

const fryer = normalizeFryerOilEntryData({
  startDate: "2026-12-10",
  startHour: 8,
  startMinute: 0,
  fatType: "Подсолнечное масло",
  qualityStart: 5,
  qualityStartNote: "Без постороннего запаха",
  equipmentType: "Фритюрница №1",
  productType: "Картофель фри",
  endHour: 22,
  endMinute: 0,
  qualityEnd: 4,
  carryoverKg: 3,
  disposedKg: 1,
  controllerName: "Иванов И. И.",
  sourceEquipmentId: "eq-1",
});

test("из буфера: запись фритюра, не объект — нет", () => {
  assert.deepEqual(parseFryerOilClipboardRow(JSON.parse(JSON.stringify(fryer))), fryer);
  assert.equal(parseFryerOilClipboardRow("x"), null);
});

test("вставка: жир, фритюрница, продукция, оценки и контролёр из копии; дата, время и кг — из окна", () => {
  const [entry] = buildPastedFryerOilEntries({
    source: [fryer],
    edits: [{ index: 0, startTime: "09:30", endTime: "21:45", carryoverKg: "2,5", disposedKg: "" }],
    date: "2026-12-17",
  });
  assert.equal(entry.startDate, "2026-12-17");
  assert.equal(entry.startHour, 9);
  assert.equal(entry.startMinute, 30);
  assert.equal(entry.endHour, 21);
  assert.equal(entry.endMinute, 45);
  assert.equal(entry.carryoverKg, 2.5);
  assert.equal(entry.disposedKg, 0);
  assert.equal(entry.fatType, "Подсолнечное масло");
  assert.equal(entry.equipmentType, "Фритюрница №1");
  assert.equal(entry.productType, "Картофель фри");
  assert.equal(entry.qualityStart, 5);
  assert.equal(entry.qualityStartNote, "Без постороннего запаха");
  assert.equal(entry.qualityEnd, 4);
  assert.equal(entry.controllerName, "Иванов И. И.");
  assert.equal(entry.sourceEquipmentId, "eq-1");
});

test("пустое время — без часа; убранные строки не вставляются", () => {
  const entries = buildPastedFryerOilEntries({
    source: [fryer],
    edits: [
      { index: 0, startTime: "", endTime: "", carryoverKg: "-1", disposedKg: "abc" },
      { index: 4, startTime: "", endTime: "", carryoverKg: "", disposedKg: "" },
    ],
    date: "2026-12-17",
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].startHour, null);
  assert.equal(entries[0].endMinute, null);
  assert.equal(entries[0].carryoverKg, 0);
  assert.equal(entries[0].disposedKg, 0);
});
