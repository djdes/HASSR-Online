import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MONTH_DAYS_WORKDAYS,
  isWorkdaysOnly,
  monthDayTokens,
  plannedMonthDays,
  withWorkdaysOnly,
} from "@/lib/month-day-schedule";

// Месяцы — индекс с нуля: май = 4.
test("без правила — дни как есть: «last», «31» в коротком месяце пропускается", () => {
  assert.deepEqual(plannedMonthDays(["1", "15", "last"], 2026, 4), [1, 15, 31]);
  assert.deepEqual(plannedMonthDays(["31"], 2026, 10), []); // ноябрь — 30 дней
  assert.deepEqual(plannedMonthDays(["30"], 2026, 4), [30]); // 30 мая — суббота, но правила нет
});

test("«только рабочие дни»: последний день — воскресенье 31 мая → пятница 29 мая", () => {
  assert.deepEqual(plannedMonthDays(["last", MONTH_DAYS_WORKDAYS], 2026, 4), [29]);
});

test("«только рабочие дни»: 30-е (Ранкон) — суббота 30 мая → пятница 29 мая; 30 ноября — понедельник, остаётся", () => {
  assert.deepEqual(plannedMonthDays(["30", MONTH_DAYS_WORKDAYS], 2026, 4), [29]);
  assert.deepEqual(plannedMonthDays(["30", MONTH_DAYS_WORKDAYS], 2026, 10), [30]);
});

test("«только рабочие дни» учитывает праздники: 12 июня 2026 — День России → 11 июня", () => {
  assert.deepEqual(plannedMonthDays(["12", MONTH_DAYS_WORKDAYS], 2026, 5), [11]);
});

test("начало месяца в каникулах — вперёд: 1 января 2026 → 9 января", () => {
  assert.deepEqual(plannedMonthDays(["1", MONTH_DAYS_WORKDAYS], 2026, 0), [9]);
});

test("два дня, переехавшие на один рабочий, — одна уборка", () => {
  // 30 и 31 мая 2026 — суббота и воскресенье.
  assert.deepEqual(plannedMonthDays(["30", "last", MONTH_DAYS_WORKDAYS], 2026, 4), [29]);
});

test("правило не считается днём и включается/выключается без потери дней", () => {
  const tokens = ["15", "last", MONTH_DAYS_WORKDAYS];
  assert.equal(isWorkdaysOnly(tokens), true);
  assert.deepEqual(monthDayTokens(tokens), ["15", "last"]);
  assert.deepEqual(withWorkdaysOnly(["15", "last"], true), tokens);
  assert.deepEqual(withWorkdaysOnly(tokens, false), ["15", "last"]);
  assert.deepEqual(plannedMonthDays([MONTH_DAYS_WORKDAYS], 2026, 4), []);
});

test("2027 год (постановление № 1187): 31 декабря — выходной, 20 февраля — рабочая суббота", () => {
  // Декабрь 2027: 31-е (пт) — перенесённый выходной → четверг 30-е.
  assert.deepEqual(plannedMonthDays(["last", MONTH_DAYS_WORKDAYS], 2027, 11), [30]);
  // Февраль 2027: суббота 20-го рабочая — уборка остаётся 20-го; понедельник 22-го — выходной → 20-е.
  assert.deepEqual(plannedMonthDays(["20", MONTH_DAYS_WORKDAYS], 2027, 1), [20]);
  assert.deepEqual(plannedMonthDays(["22", MONTH_DAYS_WORKDAYS], 2027, 1), [20]);
  // Май 2027: 1–3 мая выходные, назад в мае рабочих нет — вперёд, на вторник 4-е.
  assert.deepEqual(plannedMonthDays(["3", MONTH_DAYS_WORKDAYS], 2027, 4), [4]);
});
