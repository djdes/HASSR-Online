import { jsPDF } from "jspdf";
import type { Locale } from "@/i18n/locales";
import { journalPdfCopy } from "@/i18n/journal-pdf-copy";
import type { OwnJournalExportTable } from "@/lib/own-journal-export";
import { daysInMonthKey, parseMonthKey } from "@/lib/own-journal-sheet";
import { registerJournalUnicodeFont } from "@/lib/pdf-journal-font";
import { JOURNAL_FOOTER_TEXT_BAND_MM, JOURNAL_SHEET_MARGIN_MM } from "@/lib/pdf-journal-sheet";
import { journalAutoTable } from "@/lib/pdf-journal-table";
import { registerPageLabelSlot, resetPageLabelSlots, stampJournalPageNumbers } from "@/lib/pdf-page-labels";

/**
 * Файлы своего журнала за месяц (2026-12-08): Excel и PDF из одной таблицы
 * (`ownJournalExportTable`). Шапка — как на листе страницы: организация,
 * «СИСТЕМА ХАССП», название, «Начат / Окончен», периодичность.
 */

export type OwnJournalFileInput = {
  organization: string;
  title: string;
  monthKey: string;
  /** Месяц ещё идёт — «Окончен» в шапке пуст, как на листе. */
  monthOpen: boolean;
  frequency: string;
  table: OwnJournalExportTable;
  locale: Locale;
  /** Текст вместо таблицы, когда в журнале нет критериев. */
  emptyText: string;
  /** Подписи строк над таблицей в Excel. */
  words: { period: string; sheetName: string };
};

const two = (value: number) => String(value).padStart(2, "0");

/** «01.12.2026» и «31.12.2026» месяца; «Окончен» пуст, пока месяц идёт. */
export function ownJournalFileDates(monthKey: string, monthOpen: boolean): { started: string; finished: string } {
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return { started: "", finished: "" };
  const tail = `${two(parsed.month)}.${parsed.year}`;
  return { started: `01.${tail}`, finished: monthOpen ? "" : `${two(daysInMonthKey(monthKey))}.${tail}` };
}

/** Клетки шапки и тела по сетке: куда встаёт каждая с учётом объединений. */
export type PlacedCell<T> = { row: number; column: number; rowSpan: number; colSpan: number; cell: T };

export function placeCells<T extends { colSpan?: number; rowSpan?: number }>(rows: readonly (readonly T[])[]): PlacedCell<T>[] {
  const taken = new Set<string>();
  const placed: PlacedCell<T>[] = [];
  rows.forEach((cells, row) => {
    let column = 0;
    for (const cell of cells) {
      while (taken.has(`${row}:${column}`)) column += 1;
      const rowSpan = cell.rowSpan ?? 1;
      const colSpan = cell.colSpan ?? 1;
      for (let r = 0; r < rowSpan; r += 1) for (let c = 0; c < colSpan; c += 1) taken.add(`${row + r}:${column + c}`);
      placed.push({ row, column, rowSpan, colSpan, cell });
      column += colSpan;
    }
  });
  return placed;
}

// ------------------------------------------------------------- Excel

const HEAD_FILL = "FFF2F2F2";
const VIOLATION_FILL = "FFFDE4E1";
const VIOLATION_INK = "FFA13A32";

export async function ownJournalWorkbook(input: OwnJournalFileInput): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")).default;
  const copy = journalPdfCopy(input.locale);
  const { table } = input;
  const width = Math.max(table.widths.length, 4);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(input.words.sheetName.replace(/[\\/*?:[\]]/g, " ").slice(0, 31) || "Sheet", {
    pageSetup: { paperSize: 9, orientation: table.landscape ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const thin = { style: "thin" as const, color: { argb: "FF000000" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const dates = ownJournalFileDates(input.monthKey, input.monthOpen);
  const period = dates.finished ? `${dates.started} — ${dates.finished}` : dates.started;

  const lines: { text: string; bold?: boolean; size?: number }[] = [
    { text: input.organization, bold: true },
    { text: copy("system") },
    { text: input.title, bold: true, size: 14 },
    { text: `${input.words.period}: ${period}` },
    ...(input.frequency ? [{ text: `${copy("periodicity")}: ${input.frequency}` }] : []),
  ];
  lines.forEach((line, index) => {
    const row = index + 1;
    sheet.mergeCells(row, 1, row, width);
    const cell = sheet.getCell(row, 1);
    cell.value = line.text;
    cell.font = { bold: line.bold, size: line.size ?? 11 };
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  let top = lines.length + 2;

  if (table.widths.length === 0) {
    sheet.mergeCells(top, 1, top, width);
    sheet.getCell(top, 1).value = input.emptyText;
    sheet.getColumn(1).width = 40;
    return (await book.xlsx.writeBuffer()) as ArrayBuffer;
  }
  table.widths.forEach((value, index) => {
    sheet.getColumn(index + 1).width = value;
  });

  for (const item of placeCells(table.head)) {
    const row = top + item.row;
    const column = item.column + 1;
    if (item.rowSpan > 1 || item.colSpan > 1) sheet.mergeCells(row, column, row + item.rowSpan - 1, column + item.colSpan - 1);
    for (let r = 0; r < item.rowSpan; r += 1) {
      for (let c = 0; c < item.colSpan; c += 1) {
        const cell = sheet.getCell(row + r, column + c);
        cell.border = border;
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
        cell.font = { bold: true };
        cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
      }
    }
    sheet.getCell(row, column).value = item.cell.text;
  }
  // Шапка таблицы повторяется на каждой печатной странице.
  sheet.pageSetup.printTitlesRow = `${top}:${top + table.head.length - 1}`;
  top += table.head.length;

  for (const item of placeCells(table.body)) {
    const row = top + item.row;
    const column = item.column + 1;
    if (item.colSpan > 1) sheet.mergeCells(row, column, row, column + item.colSpan - 1);
    for (let c = 0; c < item.colSpan; c += 1) {
      const cell = sheet.getCell(row, column + c);
      cell.border = border;
      if (item.cell.head) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
      if (item.cell.violation) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VIOLATION_FILL } };
    }
    const cell = sheet.getCell(row, column);
    // Числа — числами: по графе можно считать и строить график.
    const number = /^-?\d+([.,]\d+)?$/.test(item.cell.text) ? Number(item.cell.text.replace(",", ".")) : null;
    cell.value = number !== null && Number.isFinite(number) ? number : item.cell.text;
    cell.font = { bold: item.cell.head || item.cell.violation, color: item.cell.violation ? { argb: VIOLATION_INK } : undefined };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: item.cell.align ?? "center" };
  }
  top += table.body.length + 1;

  for (const note of table.notes) {
    sheet.mergeCells(top, 1, top, width);
    const cell = sheet.getCell(top, 1);
    cell.value = note;
    cell.font = { italic: true, size: 10 };
    cell.alignment = { wrapText: true, vertical: "top" };
    // Объединённая клетка сама высоту не подбирает: считаем строки по ширине таблицы.
    const chars = table.widths.reduce((sum, value) => sum + value, 0);
    sheet.getRow(top).height = Math.max(15, Math.ceil(note.length / Math.max(20, chars)) * 14);
    top += 1;
  }
  return (await book.xlsx.writeBuffer()) as ArrayBuffer;
}

// ------------------------------------------------------------- PDF

type Rgb = [number, number, number];
const PDF_HEAD_FILL: Rgb = [242, 242, 242];
const PDF_VIOLATION_FILL: Rgb = [253, 228, 225];
const PDF_VIOLATION_INK: Rgb = [140, 40, 32];

function finalY(doc: jsPDF, fallback: number): number {
  return (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? fallback;
}

/** PDF месяца на листе А4. Отрисовка синхронная (общие слоты номеров страниц — модульные). */
export function ownJournalPdf(input: OwnJournalFileInput): Uint8Array {
  const { table, locale } = input;
  const copy = journalPdfCopy(locale);
  const doc = new jsPDF({ orientation: table.landscape ? "landscape" : "portrait", unit: "mm", format: "a4" });
  const font = registerJournalUnicodeFont(doc);
  doc.setFont(font, "normal");
  resetPageLabelSlots();
  const margin = JOURNAL_SHEET_MARGIN_MM;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const width = pageWidth - margin * 2;
  const side = Math.min(58, width * 0.26);
  const dates = ownJournalFileDates(input.monthKey, input.monthOpen);

  journalAutoTable(doc, {
    startY: margin,
    theme: "grid",
    styles: { font, fontSize: 10, cellPadding: 2, halign: "center", overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: side }, 1: { cellWidth: width - side * 2 }, 2: { cellWidth: side } },
    body: [
      [
        { content: input.organization, rowSpan: 2, styles: { fontStyle: "bold", fontSize: 9 } },
        { content: copy("system") },
        { content: `${copy("started")} ${dates.started}\n${copy("finished")} ${dates.finished || "__________"}`, styles: { halign: "left" } },
      ],
      [{ content: input.title.toUpperCase(), styles: { fontStyle: "bold" } }, { content: " ", styles: { minCellHeight: 9 } }],
      ...(input.frequency
        ? [
            [
              { content: copy("periodicity"), styles: { fontStyle: "bold" as const, fillColor: PDF_HEAD_FILL } },
              { content: input.frequency, colSpan: 2, styles: { halign: "left" as const } },
            ],
          ]
        : []),
    ],
    didDrawCell: (data) => {
      if (data.section !== "body" || data.row.index !== 1 || data.column.index !== 2) return;
      registerPageLabelSlot(doc, {
        x: data.cell.x,
        y: data.cell.y,
        width: data.cell.width,
        height: data.cell.height,
        maxWidth: data.cell.width - 4,
        fontSize: 10,
        fontStyle: "bold",
      });
    },
  });

  let y = finalY(doc, margin + 24);
  if (table.widths.length === 0) {
    doc.setFont(font, "normal");
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(input.emptyText, width) as string[], margin, y + 8);
  } else {
    const days = table.widths.length > 20;
    const total = table.widths.reduce((sum, value) => sum + value, 0);
    journalAutoTable(doc, {
      startY: y,
      theme: "grid",
      styles: { font, fontSize: days ? 7 : 9, cellPadding: days ? 0.7 : 1.4, halign: "center", overflow: "linebreak" },
      columnStyles: Object.fromEntries(table.widths.map((value, index) => [index, { cellWidth: (width * value) / total }])),
      head: table.head.map((row) => row.map((cell) => ({ content: cell.text, colSpan: cell.colSpan ?? 1, rowSpan: cell.rowSpan ?? 1 }))),
      body: table.body.map((row) =>
        row.map((cell) => ({
          content: cell.text,
          colSpan: cell.colSpan ?? 1,
          styles: {
            halign: cell.align ?? ("center" as const),
            ...(cell.head ? { fontStyle: "bold" as const, fillColor: PDF_HEAD_FILL } : {}),
            ...(cell.violation ? { fontStyle: "bold" as const, fillColor: PDF_VIOLATION_FILL, textColor: PDF_VIOLATION_INK } : {}),
          },
        })),
      ),
    });
    y = finalY(doc, y);
  }

  doc.setFont(font, "italic");
  doc.setFontSize(8.5);
  const lineHeight = 3.9;
  y += 5;
  for (const note of table.notes) {
    const lines = doc.splitTextToSize(note, width) as string[];
    if (y + lines.length * lineHeight > pageHeight - margin - JOURNAL_FOOTER_TEXT_BAND_MM) {
      doc.addPage();
      y = margin + 4;
    }
    doc.text(lines, margin, y);
    y += lines.length * lineHeight + 1.5;
  }

  stampJournalPageNumbers(doc, font, locale);
  return new Uint8Array(doc.output("arraybuffer"));
}
