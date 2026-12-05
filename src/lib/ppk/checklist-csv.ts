/**
 * «Скачать список» пунктов ППК (spec `ppk-improvements-2026-12-05`): CSV для
 * Excel — UTF-8 с BOM, разделитель «;», строки через CRLF (RFC 4180).
 */

export type PpkChecklistRow = { number: string; section: string; title: string; status: string; revision: string };

const COLUMNS: readonly (keyof PpkChecklistRow)[] = ["number", "section", "title", "status", "revision"];
const SEPARATOR = ";";
const NEWLINE = "\r\n";
/** Начало формулы в Excel и LibreOffice (OWASP «CSV injection»). */
const FORMULA_START = /^[=+\-@\t\r]/;
/** «1.1», «2.10» — Excel в русской раскладке превратил бы их в даты. */
const DOTTED_NUMBER = /^\d+(?:\.\d+)+$/;

/** Ячейка CSV: похожее на формулу — с апострофом; «;», кавычки и переводы строк — в кавычках. */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Номер пункта текстом: `="1.1"` — наша формула из цифр и точек (не данные
 * пользователя), в кавычках по RFC 4180; остальное — как обычная ячейка.
 */
function numberCell(value: string): string {
  return DOTTED_NUMBER.test(value) ? `"=""${value}"""` : csvCell(value);
}

function line(row: PpkChecklistRow): string {
  return COLUMNS.map((column) => (column === "number" ? numberCell(row[column]) : csvCell(row[column]))).join(SEPARATOR);
}

/** CSV списка: строка заголовков и по строке на пункт. */
export function ppkChecklistCsv(header: PpkChecklistRow, rows: readonly PpkChecklistRow[]): string {
  const headerLine = COLUMNS.map((column) => csvCell(header[column])).join(SEPARATOR);
  return `﻿${[headerLine, ...rows.map(line)].join(NEWLINE)}${NEWLINE}`;
}

/** `ppk-items-ГГГГ-ММ-ДД.csv` по местной дате. */
export function ppkChecklistFileName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `ppk-items-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.csv`;
}
