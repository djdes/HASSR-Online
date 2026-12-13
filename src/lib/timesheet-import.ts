import ExcelJS from "exceljs";
import { daysInMonth, type NameMatch } from "@/lib/timesheet-match";

/**
 * Загрузка табеля (2026-12-13): разбор файла табеля.
 *
 * Формат — выгрузка Google Таблицы в .xlsx, лист на месяц («11.26 (ОФ)»),
 * над шапкой — «ноябрь 2026г (01.11 - 30.11)», в шапке «№ / ФИО /
 * подразделение / должность / 1 … 31», в клетках дней — часы. Строки
 * разделов («Администрация», «Итого:», «ВСЕГО:») пропускаются. Один человек
 * может стоять в нескольких строках (разные периоды или подразделения).
 *
 * Разбор сетки (`parseTimesheetGrid`) чистый — его проверяют тесты; чтение
 * .xlsx и ссылки Google Таблиц — тонкие обёртки над ним.
 */

/** Предел файла и ответа Google: табель на сотню людей весит десятки килобайт. */
export const TIMESHEET_MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS_PER_SHEET = 3000;
const MAX_COLUMNS = 80;

export type TimesheetDays = Record<string, number | null>;

export type TimesheetRow = {
  /** Номер строки в листе (с 1). */
  line: number;
  /** ФИО без цифр и лишних пробелов. */
  name: string;
  rawName: string;
  /** Подразделение; «—» и пусто — null. */
  subdivision: string | null;
  position: string;
  /** День месяца → часы (null — день отмечен без часов, например «Я»). */
  days: TimesheetDays;
};

export type TimesheetWarning = {
  code: "monthNotDetected" | "daysBeyondMonth" | "sheetSkipped" | "noRows";
  sheet: string;
  count?: number;
};

export type TimesheetMonth = {
  sheetName: string;
  year: number | null;
  month: number | null;
  monthSource: "header" | "title" | null;
  rows: TimesheetRow[];
};

export type ParsedTimesheet = { months: TimesheetMonth[]; warnings: TimesheetWarning[] };

const MONTH_STEMS: Array<[RegExp, number]> = [
  [/^январ/, 1],
  [/^феврал/, 2],
  [/^март/, 3],
  [/^апрел/, 4],
  [/^ма[йя]/, 5],
  [/^июн/, 6],
  [/^июл/, 7],
  [/^август/, 8],
  [/^сентябр/, 9],
  [/^октябр/, 10],
  [/^ноябр/, 11],
  [/^декабр/, 12],
];

/** Значение клетки ExcelJS → простое значение (формула → результат, rich text → текст). */
export function plainCellValue(value: unknown): string | number | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? 1 : null;
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("result" in record) return plainCellValue(record.result);
    if (Array.isArray(record.richText)) {
      return (record.richText as Array<{ text?: unknown }>).map((part) => String(part.text ?? "")).join("");
    }
    if ("text" in record) return plainCellValue(record.text);
    if ("error" in record) return null;
  }
  return null;
}

function cellText(value: unknown): string {
  const plain = plainCellValue(value);
  if (plain === null) return "";
  if (plain instanceof Date) return plain.toISOString().slice(0, 10);
  return String(plain).replace(/[\s ]+/g, " ").trim();
}

function cellNumber(value: unknown): number | null {
  const plain = plainCellValue(value);
  if (typeof plain === "number") return Number.isFinite(plain) ? plain : null;
  if (typeof plain === "string") {
    const text = plain.replace(/[\s ]+/g, "").replace(",", ".");
    if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  }
  return null;
}

/** Номер дня в шапке: число 1..31 или дата (берём день). */
function headerDay(value: unknown): number | null {
  const plain = plainCellValue(value);
  if (plain instanceof Date) return plain.getUTCDate();
  const number = cellNumber(plain);
  return number !== null && Number.isInteger(number) && number >= 1 && number <= 31 ? number : null;
}

/** «ноябрь 2026г (01.11 - 30.11)» → { month: 11, year: 2026 }. */
export function monthFromText(text: string): { year: number; month: number } | null {
  const words = text.toLocaleLowerCase("ru").replace(/ё/g, "е").split(/[^\p{L}\d]+/u).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const found = MONTH_STEMS.find(([stem]) => stem.test(words[i]));
    if (!found) continue;
    const yearMatch = (words[i + 1] ?? "").match(/^(\d{4})/);
    if (yearMatch) return { month: found[1], year: Number(yearMatch[1]) };
  }
  return null;
}

/** Название листа «11.26 (ОФ)» → { month: 11, year: 2026 }. */
export function monthFromSheetTitle(title: string): { year: number; month: number } | null {
  const match = title.match(/(?:^|\D)(\d{1,2})[.\-/](\d{4}|\d{2})(?!\d)/);
  if (!match) return null;
  const month = Number(match[1]);
  const rawYear = Number(match[2]);
  const year = match[2].length === 2 ? 2000 + rawYear : rawYear;
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return { month, year };
}

/** «Румянцева Светлана  070839» → «Румянцева Светлана». */
export function cleanPersonName(raw: string): string {
  return raw
    .replace(/\d+/g, " ")
    .replace(/[\s ]+/g, " ")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
    .trim();
}

function cleanSubdivision(raw: string): string | null {
  const text = raw.replace(/[\s ]+/g, " ").trim();
  return /\p{L}|\d/u.test(text) ? text : null;
}

/** Часы дня: число > 0 — часы; «Я» (явка) — отработан без часов; остальное — не работал. */
function dayValue(value: unknown): { worked: boolean; hours: number | null } {
  const number = cellNumber(value);
  if (number !== null) return number > 0 ? { worked: true, hours: Math.round(number * 100) / 100 } : { worked: false, hours: null };
  const text = cellText(value).toLocaleLowerCase("ru");
  if (text === "я") return { worked: true, hours: null };
  return { worked: false, hours: null };
}

type HeaderLayout = {
  row: number;
  numberCol: number | null;
  nameCol: number;
  subdivisionCol: number | null;
  positionCol: number | null;
  dayCols: Array<{ col: number; day: number }>;
};

function findHeader(grid: readonly unknown[][]): HeaderLayout | null {
  const limit = Math.min(grid.length, 30);
  for (let r = 0; r < limit; r++) {
    const row = grid[r] ?? [];
    const texts = row.map((cell) => cellText(cell).toLocaleLowerCase("ru").replace(/ё/g, "е"));
    const nameCol = texts.findIndex((text) => /^ф\.?\s*и\.?\s*о\.?/.test(text) || text === "сотрудник");
    if (nameCol < 0) continue;
    const find = (pattern: RegExp) => {
      const index = texts.findIndex((text) => pattern.test(text));
      return index >= 0 ? index : null;
    };
    const dayCols: Array<{ col: number; day: number }> = [];
    const seen = new Set<number>();
    for (let c = nameCol + 1; c < row.length; c++) {
      const day = headerDay(row[c]);
      if (day === null || seen.has(day)) continue;
      seen.add(day);
      dayCols.push({ col: c, day });
    }
    return {
      row: r,
      numberCol: find(/^(№|#|n$|п\/п|номер)/),
      nameCol,
      subdivisionCol: find(/подраздел|отдел|объект|точка/),
      positionCol: find(/должн/),
      dayCols,
    };
  }
  return null;
}

const SECTION_NAME = /^(итого|всего|итог)(\s|$)/iu;

/** Лист табеля (сетка значений клеток, строки и столбцы с нуля) → месяц. */
export function parseTimesheetGrid(
  sheetName: string,
  grid: readonly unknown[][],
): { month: TimesheetMonth | null; warnings: TimesheetWarning[] } {
  const warnings: TimesheetWarning[] = [];
  const header = findHeader(grid);
  if (!header || header.dayCols.length === 0) {
    return { month: null, warnings: [{ code: "sheetSkipped", sheet: sheetName }] };
  }

  let detected: { year: number; month: number } | null = null;
  let monthSource: TimesheetMonth["monthSource"] = null;
  for (let r = 0; r <= header.row && !detected; r++) {
    for (const cell of grid[r] ?? []) {
      const found = monthFromText(cellText(cell));
      if (found) {
        detected = found;
        monthSource = "header";
        break;
      }
    }
  }
  if (!detected) {
    detected = monthFromSheetTitle(sheetName);
    if (detected) monthSource = "title";
  }
  if (!detected) warnings.push({ code: "monthNotDetected", sheet: sheetName });
  const lastDay = detected ? daysInMonth(detected.year, detected.month) : 31;

  const rows: TimesheetRow[] = [];
  let beyond = 0;
  for (let r = header.row + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const rawName = cellText(row[header.nameCol]);
    const name = cleanPersonName(rawName);
    if (!name || SECTION_NAME.test(name)) continue;
    if (header.numberCol !== null && cellNumber(row[header.numberCol]) === null) continue;
    const position = header.positionCol !== null ? cellText(row[header.positionCol]) : "";
    const days: TimesheetDays = {};
    for (const { col, day } of header.dayCols) {
      const value = dayValue(row[col]);
      if (!value.worked) continue;
      if (day > lastDay) {
        beyond += 1;
        continue;
      }
      days[String(day)] = value.hours;
    }
    // Без номера строки раздел («Администрация») отличаем по пустой должности и дням.
    if (header.numberCol === null && !position && Object.keys(days).length === 0) continue;
    rows.push({
      line: r + 1,
      name,
      rawName,
      subdivision: header.subdivisionCol !== null ? cleanSubdivision(cellText(row[header.subdivisionCol])) : null,
      position,
      days,
    });
  }
  if (beyond > 0) warnings.push({ code: "daysBeyondMonth", sheet: sheetName, count: beyond });
  if (rows.length === 0) warnings.push({ code: "noRows", sheet: sheetName });

  return {
    month: {
      sheetName,
      year: detected?.year ?? null,
      month: detected?.month ?? null,
      monthSource,
      rows,
    },
    warnings,
  };
}

/** .xlsx → месяцы табеля (листы без шапки «ФИО» пропускаются с предупреждением). */
export async function parseTimesheetWorkbook(buffer: ArrayBuffer | Uint8Array): Promise<ParsedTimesheet> {
  const workbook = new ExcelJS.Workbook();
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  await workbook.xlsx.load(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  const months: TimesheetMonth[] = [];
  const warnings: TimesheetWarning[] = [];
  for (const sheet of workbook.worksheets) {
    if (sheet.state === "veryHidden") continue;
    const grid: unknown[][] = [];
    const rowCount = Math.min(sheet.rowCount, MAX_ROWS_PER_SHEET);
    const columnCount = Math.min(sheet.columnCount, MAX_COLUMNS);
    for (let r = 1; r <= rowCount; r++) {
      const row = sheet.getRow(r);
      const values: unknown[] = [];
      for (let c = 1; c <= columnCount; c++) values.push(row.getCell(c).value);
      grid.push(values);
    }
    const parsed = parseTimesheetGrid(sheet.name, grid);
    warnings.push(...parsed.warnings);
    if (parsed.month) months.push(parsed.month);
  }
  return { months, warnings };
}

/**
 * Ссылка на Google Таблицу → ссылка выгрузки .xlsx. Только
 * `https://docs.google.com/spreadsheets/d/<id>/…` — сервер не ходит по
 * произвольным адресам из запроса.
 */
export function googleSheetsExportUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
  const match = url.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,})(?:\/|$)/);
  return match ? `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=xlsx` : null;
}

export type SheetDownload =
  | { ok: true; buffer: Uint8Array }
  | { ok: false; code: "badUrl" | "notPublic" | "unavailable" | "tooLarge" };

/** Скачать открытую Google Таблицу как .xlsx (с пределом размера). */
export async function downloadGoogleSheet(
  input: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SheetDownload> {
  const exportUrl = googleSheetsExportUrl(input);
  if (!exportUrl) return { ok: false, code: "badUrl" };
  let response: Response;
  try {
    response = await fetchImpl(exportUrl, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  } catch {
    return { ok: false, code: "unavailable" };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, code: "notPublic" };
  if (!response.ok || !response.body) return { ok: false, code: "unavailable" };
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > TIMESHEET_MAX_BYTES) return { ok: false, code: "tooLarge" };
  // Закрытая таблица отдаёт страницу входа Google вместо файла.
  if ((response.headers.get("content-type") ?? "").includes("text/html")) return { ok: false, code: "notPublic" };

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > TIMESHEET_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return { ok: false, code: "tooLarge" };
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // .xlsx — zip: начинается с «PK».
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return { ok: false, code: "notPublic" };
  return { ok: true, buffer };
}

/** Ответ `POST /api/staff/timesheet/preview` (тип общий с окном загрузки). */
export type TimesheetPreview = {
  months: Array<
    Omit<TimesheetMonth, "rows"> & {
      rows: Array<TimesheetRow & { match: NameMatch }>;
    }
  >;
  warnings: TimesheetWarning[];
  /** Подразделения табеля: ключ сопоставления, как в файле, строк, предложенный объект. */
  subdivisions: Array<{ key: string; name: string | null; rows: number; suggestedBuildingId: string | null }>;
  staff: Array<{ id: string; name: string; positionTitle: string | null; buildingIds: string[] }>;
  /** Объекты для выбора (руководителю точки — только его). */
  buildings: Array<{ id: string; name: string; kind: string }>;
  /** Месяцы («2026-11»), за которые табель уже загружен — загрузка их заменит. */
  existingMonths: string[];
};
