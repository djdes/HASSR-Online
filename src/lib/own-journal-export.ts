import type { OwnJournalForm } from "@/lib/own-journals";
import {
  formatOwnJournalMoment,
  type OwnJournalColumnGroup,
  type OwnJournalDayGrid,
  type OwnJournalRow,
} from "@/lib/own-journal-sheet";

/**
 * Таблица месяца для файлов своего журнала (2026-12-08): те же графы и значения,
 * что на листе страницы, в виде, из которого пишутся и Excel, и PDF. Чистая
 * функция: один расчёт — два файла, расхождений между ними быть не может.
 */

export type OwnJournalExportWords = {
  number: string;
  moment: string;
  note: string;
  score: string;
  signer: string;
  criterion: string;
  /** Отметка у времени исправленной записи: «испр.». */
  editedMark: string;
  editsLegend: string;
  editItemRow: (input: { number: number; name: string; moment: string }) => string;
  editItemDay: (input: { day: number; name: string; moment: string }) => string;
  daysLegend: string;
  signersLegend: string;
};

export type OwnJournalExportHead = { text: string; colSpan?: number; rowSpan?: number };
export type OwnJournalExportCell = {
  text: string;
  /** Нарушение — клетка выделяется. */
  violation?: boolean;
  /** Клетка-заголовок внутри тела: раздел, «Итог, %», «Ответственный». */
  head?: boolean;
  colSpan?: number;
  align?: "left" | "center";
};

export type OwnJournalExportTable = {
  head: OwnJournalExportHead[][];
  body: OwnJournalExportCell[][];
  /** Доли ширины граф (в сумме — любая величина). */
  widths: number[];
  /** Строки под таблицей: расшифровка подписей, исправления. */
  notes: string[];
  /** Лист шире книжной страницы: много граф или «По дням месяца». */
  landscape: boolean;
};

export type OwnJournalExportInput = {
  form: OwnJournalForm;
  groups: readonly OwnJournalColumnGroup[];
  /** Записи месяца строками (лист «Записи строками»). */
  rows: readonly OwnJournalRow[];
  /** Месяц по дням (лист «По дням месяца»). */
  grid: OwnJournalDayGrid;
  hasScore: boolean;
  hasNotes: boolean;
  timeZone: string;
  words: OwnJournalExportWords;
};

/** С какого числа граф критериев лист «Записи строками» печатается альбомным. */
export const OWN_JOURNAL_LANDSCAPE_FROM = 6;

const WIDTH = { number: 6, moment: 15, criterion: 16, note: 26, score: 10, signer: 24, title: 46, day: 5 } as const;

function rowsTable(input: OwnJournalExportInput): OwnJournalExportTable {
  const { groups, rows, hasNotes, hasScore, words, timeZone } = input;
  const columns = groups.flatMap((group) => group.columns);
  const grouped = groups.length > 1;
  const span = grouped ? 2 : undefined;
  const tail: OwnJournalExportHead[] = [
    ...(hasNotes ? [{ text: words.note, rowSpan: span }] : []),
    ...(hasScore ? [{ text: words.score, rowSpan: span }] : []),
    { text: words.signer, rowSpan: span },
  ];
  const lead: OwnJournalExportHead[] = [
    { text: words.number, rowSpan: span },
    { text: words.moment, rowSpan: span },
  ];
  const head: OwnJournalExportHead[][] = grouped
    ? [
        [...lead, ...groups.map((group) => ({ text: group.title, colSpan: group.columns.length })), ...tail],
        columns.map((column) => ({ text: column.title })),
      ]
    : [[...lead, ...columns.map((column) => ({ text: column.title })), ...tail]];

  const body = rows.map((row, index): OwnJournalExportCell[] => [
    { text: String(index + 1) },
    { text: `${formatOwnJournalMoment(row.completedAt, timeZone)}${row.edited ? ` ${words.editedMark}` : ""}` },
    ...columns.map((column): OwnJournalExportCell => {
      const cell = row.cells[column.id];
      return cell ? { text: cell.text, ...(cell.violation ? { violation: true } : {}) } : { text: "" };
    }),
    ...(hasNotes ? [{ text: row.note, align: "left" as const }] : []),
    ...(hasScore ? [{ text: row.percent === null ? "" : String(row.percent), ...(row.percent !== null && row.violation ? { violation: true } : {}) }] : []),
    { text: row.signer, align: "left" as const },
  ]);

  const edits = rows.flatMap((row, index) =>
    row.edited
      ? [words.editItemRow({ number: index + 1, name: row.edited.by || "—", moment: formatOwnJournalMoment(row.edited.at, timeZone) })]
      : [],
  );
  return {
    head,
    body,
    widths: [
      WIDTH.number,
      WIDTH.moment,
      ...columns.map(() => WIDTH.criterion),
      ...(hasNotes ? [WIDTH.note] : []),
      ...(hasScore ? [WIDTH.score] : []),
      WIDTH.signer,
    ],
    notes: edits.length ? [`${words.editsLegend}: ${edits.join("; ")}.`] : [],
    landscape: columns.length >= OWN_JOURNAL_LANDSCAPE_FROM,
  };
}

function daysTable(input: OwnJournalExportInput): OwnJournalExportTable {
  const { groups, grid, hasScore, words, timeZone } = input;
  const grouped = groups.length > 1;
  const width = grid.days.length + 1;
  const body: OwnJournalExportCell[][] = [];
  for (const group of groups) {
    if (grouped) body.push([{ text: group.title, head: true, colSpan: width, align: "left" }]);
    for (const column of group.columns) {
      body.push([
        { text: column.title, align: "left" },
        ...grid.days.map((day): OwnJournalExportCell => {
          const cell = grid.cells[column.id]?.[day];
          return cell ? { text: cell.text, ...(cell.violation ? { violation: true } : {}) } : { text: "" };
        }),
      ]);
    }
  }
  if (hasScore) {
    body.push([
      { text: words.score, head: true, align: "left" },
      ...grid.days.map((day) => {
        const percent = grid.percent[day];
        return { text: percent === null || percent === undefined ? "" : String(percent) };
      }),
    ]);
  }
  body.push([
    { text: words.signer, head: true, align: "left" },
    ...grid.days.map((day) => ({ text: `${grid.signers[day] ?? ""}${grid.edited[day] ? "*" : ""}` })),
  ]);

  const edits = grid.days.flatMap((day) => {
    const edit = grid.edited[day];
    return edit ? [words.editItemDay({ day, name: edit.by || "—", moment: formatOwnJournalMoment(edit.at, timeZone) })] : [];
  });
  const legend = grid.legend.length ? ` ${words.signersLegend}: ${grid.legend.map((item) => `${item.mark} — ${item.name}`).join("; ")}.` : "";
  return {
    head: [[{ text: words.criterion }, ...grid.days.map((day) => ({ text: String(day) }))]],
    body,
    widths: [WIDTH.title, ...grid.days.map(() => WIDTH.day)],
    notes: [`${words.daysLegend}${legend}`, ...(edits.length ? [`* ${words.editsLegend}: ${edits.join("; ")}.`] : [])],
    landscape: true,
  };
}

/** Таблица месяца: «Записи строками» или «По дням месяца». Без критериев — пустая. */
export function ownJournalExportTable(input: OwnJournalExportInput): OwnJournalExportTable {
  if (input.groups.every((group) => group.columns.length === 0)) return { head: [], body: [], widths: [], notes: [], landscape: false };
  return input.form === "days" ? daysTable(input) : rowsTable(input);
}

// ------------------------------------------------------------- запрос файла

export const OWN_JOURNAL_EXPORT_FORMATS = ["xlsx", "pdf"] as const;
export type OwnJournalExportFormat = (typeof OWN_JOURNAL_EXPORT_FORMATS)[number];

export function parseOwnJournalExportFormat(value: string | null | undefined): OwnJournalExportFormat | null {
  return OWN_JOURNAL_EXPORT_FORMATS.find((format) => format === value) ?? null;
}

/** Адрес файла месяца на странице журнала. */
export function ownJournalExportPath(journalId: string, format: OwnJournalExportFormat, monthKey: string): string {
  return `/api/journals/own/${encodeURIComponent(journalId)}/export?format=${format}&month=${encodeURIComponent(monthKey)}`;
}

/**
 * Имя файла: «zhurnal-<месяц>.<формат>» латиницей для старых клиентов и полное
 * название журнала для остальных (`filename*`).
 */
export function ownJournalExportFileName(title: string, monthKey: string, format: OwnJournalExportFormat): { ascii: string; full: string } {
  const clean = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return { ascii: `zhurnal-${monthKey}.${format}`, full: `${clean || "zhurnal"} ${monthKey}.${format}` };
}
