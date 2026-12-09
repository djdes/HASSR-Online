/**
 * Monthly cleaning schedule of a room: `currentMonthDays` / `generalMonthDays`
 * hold day-of-month tokens ("1".."31", "last" = last day of the month) and,
 * optionally, the rule token "workdays".
 *
 * "workdays" (2026-12-09, client request: «генеральная уборка раз в месяц —
 * только по рабочим дням, последний день месяца не всегда рабочий»): a planned
 * day that falls on a weekend or a public holiday (RU production calendar)
 * moves to the previous working day of the same month, or to the next one when
 * the month starts with days off (1–8 January). The rule lives in the same
 * array as the days so that every place that copies a room's schedule (copy
 * rooms, directory exchange, journals) carries it along without a new column.
 *
 * Pure module: used on the server and in the browser.
 */
import { getCalendarDayKind } from "@/lib/production-calendar-data";
import { daysInMonth, isoDate } from "@/lib/wheel-date";

export const MONTH_DAY_LAST = "last";
export const MONTH_DAYS_WORKDAYS = "workdays";

/** A day-of-month token ("1".."31" or "last"), not the "workdays" rule. */
export function isMonthDayToken(token: unknown): token is string {
  if (token === MONTH_DAY_LAST) return true;
  if (typeof token !== "string" || !/^\d{1,2}$/.test(token)) return false;
  const n = Number(token);
  return n >= 1 && n <= 31;
}

/** The schedule moves days off to working days. */
export function isWorkdaysOnly(tokens: readonly unknown[] | null | undefined): boolean {
  return Array.isArray(tokens) && tokens.includes(MONTH_DAYS_WORKDAYS);
}

/** Only the day tokens, without the "workdays" rule. */
export function monthDayTokens(tokens: readonly unknown[] | null | undefined): string[] {
  return Array.isArray(tokens) ? tokens.filter(isMonthDayToken) : [];
}

/** Turns the "workdays" rule on or off, keeping the days. */
export function withWorkdaysOnly(tokens: readonly string[], on: boolean): string[] {
  const days = tokens.filter((token) => token !== MONTH_DAYS_WORKDAYS);
  return on ? [...days, MONTH_DAYS_WORKDAYS] : days;
}

function isWorkingDay(year: number, monthIndex: number, day: number): boolean {
  const kind = getCalendarDayKind(isoDate(year, monthIndex, day)).kind;
  return kind !== "weekend" && kind !== "holiday";
}

/** Nearest working day of the month: back first, then forward; null if none. */
function workingDayFor(year: number, monthIndex: number, day: number, count: number): number | null {
  for (let candidate = day; candidate >= 1; candidate -= 1) {
    if (isWorkingDay(year, monthIndex, candidate)) return candidate;
  }
  for (let candidate = day + 1; candidate <= count; candidate += 1) {
    if (isWorkingDay(year, monthIndex, candidate)) return candidate;
  }
  return null;
}

/**
 * Planned days (1..N, ascending, no repeats) of one month. "31" in a shorter
 * month is skipped — "last" exists for that.
 */
export function plannedMonthDays(
  tokens: readonly unknown[] | null | undefined,
  year: number,
  monthIndex: number,
): number[] {
  const count = daysInMonth(year, monthIndex);
  const workdaysOnly = isWorkdaysOnly(tokens);
  const days = new Set<number>();
  for (const token of monthDayTokens(tokens)) {
    const day = token === MONTH_DAY_LAST ? count : Number(token);
    if (day > count) continue;
    const planned = workdaysOnly ? workingDayFor(year, monthIndex, day, count) : day;
    if (planned !== null) days.add(planned);
  }
  return [...days].sort((a, b) => a - b);
}
