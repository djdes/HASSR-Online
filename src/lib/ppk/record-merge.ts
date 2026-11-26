import { sameStaleValue } from "@/lib/stale-copy-merge";

export type PpkRecordMerge = { ok: true; data: Record<string, unknown> } | { ok: false; field: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Правка записи ППК со страницы, загруженной раньше (2026-11-26).
 *
 * Окно правки шлёт запись целиком — с теми полями, какими их загрузила
 * страница. Пока она была открыта, пункт плана могли отметить выполненным
 * из Telegram (`lastDate`, у дезинсекции и `nextDate`): старая копия
 * возвращала прежние даты, пункт снова становился просроченным, напоминания
 * шли заново. Поэтому сравниваем три версии по полям:
 *
 *   • поле, которое пользователь не менял (как в `base`), — из базы;
 *   • поле, которое не менялось в базе, — как прислал пользователь;
 *   • обе стороны изменили по-разному — конфликт (`field`), запись не сохраняем.
 */
export function mergePpkRecordData(base: unknown, incoming: unknown, current: unknown): PpkRecordMerge {
  const baseData = asRecord(base);
  const incomingData = asRecord(incoming);
  const currentData = asRecord(current);
  const data: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(incomingData), ...Object.keys(currentData), ...Object.keys(baseData)]);
  for (const key of keys) {
    const mine = incomingData[key];
    const theirs = currentData[key];
    let value: unknown;
    if (sameStaleValue(mine, baseData[key])) value = theirs;
    else if (sameStaleValue(theirs, baseData[key]) || sameStaleValue(mine, theirs)) value = mine;
    else return { ok: false, field: key };
    if (value !== undefined) data[key] = value;
  }
  return { ok: true, data };
}
