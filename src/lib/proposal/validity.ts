/**
 * «Цены действуют до …» — срок действия цен в КП (окно «КП для …»,
 * 2026-12-04). Дата из поля ввода `ГГГГ-ММ-ДД`: от сегодняшнего дня по
 * Москве и не дальше чем через год.
 *
 * Чистый модуль без сервера: его читают окно ROOT (проверка поля), схема
 * API и сборка листа. Подпись даты — своими словами месяца, а не через
 * `content.ts`, чтобы окно не тянуло каталог журналов и словари цен.
 */

export const VALID_UNTIL_MAX_DAYS = 366;

const NBSP = " ";
const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Сегодня по Москве, «ГГГГ-ММ-ДД». */
export function mskToday(now: Date): string {
  return isoDay(new Date(now.getTime() + MSK_OFFSET_MS));
}

/** «ГГГГ-ММ-ДД» и такой день есть в календаре (30 февраля — нет). */
export function isValidUntilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Допустимые даты, «ГГГГ-ММ-ДД»: от сегодня по Москве до +366 дней (границы поля даты в окне). */
export function validUntilBounds(now: Date): { min: string; max: string } {
  const min = mskToday(now);
  return { min, max: isoDay(new Date(Date.parse(`${min}T00:00:00Z`) + VALID_UNTIL_MAX_DAYS * DAY_MS)) };
}

/** Что не так с датой; null — подходит. */
export function validUntilError(value: string, now: Date): "format" | "past" | "far" | null {
  if (!isValidUntilDate(value)) return "format";
  const { min, max } = validUntilBounds(now);
  if (value < min) return "past";
  return value > max ? "far" : null;
}

/** «Цены действуют до 31 декабря 2026 г.» — как дата КП (`proposalDateLabel`). */
export function validUntilLine(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return `Цены действуют до ${day}${NBSP}${MONTHS_GENITIVE[month - 1]} ${year}${NBSP}г.`;
}
