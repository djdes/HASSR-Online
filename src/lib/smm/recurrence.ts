/** Finite fixed-day intervals preserve Moscow wall clock (UTC+3 year round). */
export function recurrenceDates(start: Date, everyDays: number, count: number, until?: Date): Date[] {
  if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 366 || !Number.isInteger(count) || count < 1 || count > 40 || !Number.isFinite(start.getTime())) throw new Error("Повтор: интервал 1–366 дней, количество 1–40");
  return Array.from({length:count}, (_,i) => new Date(start.getTime() + (i+1)*everyDays*86400000)).filter(d => !until || d <= until);
}
