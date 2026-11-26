import assert from "node:assert/strict";
import test from "node:test";

import { mergePpkRecordData } from "./record-merge";

const loaded = { object: "water", subject: "Питьевая вода", everyMonths: 6, laboratory: "", lastDate: "2026-05-01" };

test("отметку «выполнено» из Telegram не откатывает правка лаборатории со старой страницы", () => {
  const current = { ...loaded, lastDate: "2026-11-26" };
  const incoming = { ...loaded, laboratory: "ФБУЗ" };
  assert.deepEqual(mergePpkRecordData(loaded, incoming, current), {
    ok: true,
    data: { ...loaded, laboratory: "ФБУЗ", lastDate: "2026-11-26" },
  });
});

test("дезинсекция: lastDate и nextDate из Telegram сохраняются, смена подрядчика применяется", () => {
  const base = { frequency: "monthly", contractor: "", lastDate: "2026-10-26", nextDate: "2026-11-26" };
  const current = { ...base, lastDate: "2026-11-26", nextDate: "2026-12-26" };
  const result = mergePpkRecordData(base, { ...base, contractor: "ООО Дез" }, current);
  assert.deepEqual(result, { ok: true, data: { ...current, contractor: "ООО Дез" } });
});

test("одно поле изменили обе стороны по-разному — конфликт", () => {
  const result = mergePpkRecordData(loaded, { ...loaded, lastDate: "2026-11-20" }, { ...loaded, lastDate: "2026-11-26" });
  assert.deepEqual(result, { ok: false, field: "lastDate" });
});

test("одно поле изменили обе стороны одинаково — не конфликт", () => {
  const same = { ...loaded, lastDate: "2026-11-26" };
  assert.deepEqual(mergePpkRecordData(loaded, same, same), { ok: true, data: same });
});

test("без чужих изменений — ровно присланное, включая очистку поля", () => {
  const incoming = { ...loaded, lastDate: null, laboratory: "Лаб" };
  assert.deepEqual(mergePpkRecordData(loaded, incoming, loaded), { ok: true, data: incoming });
});
