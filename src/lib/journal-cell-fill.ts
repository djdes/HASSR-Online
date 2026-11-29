/**
 * Заполнение ячейки журнала-сетки действием помощника «Заполнить ячейки
 * журнала» (чат, MCP, публичный API). Чистый модуль: без БД.
 *
 * Правило (2026-11-26) — как у штатного автозаполнения: заполняется только
 * пустая ячейка (нет записи, заготовка `_autoSeeded` или очищенная — все
 * значения пустые). Уже
 * заполненная — лишь по явной просьбе пользователя (`overwrite`), и даже
 * тогда отметка человека в ней остаётся: подпись сотрудника по QR, допуск и
 * правка ответственного, фото. Эти ключи помощник не пишет никогда — иначе
 * он мог бы поставить «подпись» за сотрудника.
 */

import { isEntryDataEmpty } from "@/lib/hygiene-document";

/** Ключи отметки человека в ячейке. */
export const HUMAN_MARK_CELL_KEYS: ReadonlySet<string> = new Set([
  "confirmations",
  "confirmedAt",
  "source",
  "verification",
  "signatures",
  "signature",
  "editedById",
  "editedByName",
  "photos",
  "photoUrl",
  "photoUrls",
]);

type CellRecord = Record<string, unknown>;

function asRecord(value: unknown): CellRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as CellRecord) : null;
}

/** Пустая запись ячейки: заготовка строки или очищенная (все значения пустые). */
function isEmptyCell(record: CellRecord): boolean {
  if (isEntryDataEmpty(record)) return true;
  return Object.entries(record).every(
    ([key, value]) => key === "_autoSeeded" || value === null || value === undefined || value === ""
  );
}

function withoutKeys(record: CellRecord, drop: (key: string) => boolean): CellRecord {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)));
}

export type CellFillPlan = { action: "write"; data: unknown } | { action: "skip" };

export function planCellFill(input: {
  /** Данные ячейки в базе; undefined/null — записи нет. */
  existing: unknown;
  /** Что предлагает записать помощник. */
  next: unknown;
  /** Пользователь явно попросил перезаписать заполненные ячейки. */
  overwrite: boolean;
}): CellFillPlan {
  const nextRecord = asRecord(input.next);
  const next = nextRecord ? withoutKeys(nextRecord, (key) => HUMAN_MARK_CELL_KEYS.has(key)) : input.next;
  const existing = asRecord(input.existing);
  if (!existing || isEmptyCell(existing)) return { action: "write", data: next };
  if (!input.overwrite) return { action: "skip" };
  const kept = withoutKeys(existing, (key) => key === "_autoSeeded");
  return { action: "write", data: nextRecord ? { ...kept, ...(next as CellRecord) } : next };
}
