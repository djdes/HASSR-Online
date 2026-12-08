import { getLocale, getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/i18n/locales";
import { ownJournalScoring, type OwnJournalSheet as OwnJournalSheetSettings } from "@/lib/own-journals";
import {
  ownJournalExportFileName,
  ownJournalExportTable,
  type OwnJournalExportFormat,
  type OwnJournalExportWords,
} from "@/lib/own-journal-export";
import { ownJournalPdf, ownJournalWorkbook } from "@/lib/own-journal-files";
import { ownJournalMonthSheet, type OwnJournalLabels, type OwnJournalRecord } from "@/lib/own-journal-sheet";

/**
 * Файл месяца своего журнала — ответ маршрута (2026-12-08). Один сборщик для
 * кабинета («Скачать») и для проверяющего («Пришла проверка»): тексты — на
 * языке читателя, таблица — та же, что на листе страницы.
 */

export type OwnJournalReaderWords = {
  locale: Locale;
  labels: OwnJournalLabels;
  naShort: string;
  table: OwnJournalExportWords;
  period: string;
  sheetName: string;
  empty: string;
  noRecords: string;
};

/** Подписи листа и файла на языке запроса. */
export async function ownJournalReaderWords(): Promise<OwnJournalReaderWords> {
  const [t, tAnswers, tExport, locale] = await Promise.all([
    getTranslations("ownJournals.sheet"),
    getTranslations("ownJournals.sheet.answers"),
    getTranslations("ownJournals.export"),
    getLocale(),
  ]);
  return {
    locale: isLocale(locale) ? locale : DEFAULT_LOCALE,
    labels: {
      yes: tAnswers("yes"),
      no: tAnswers("no"),
      na: tAnswers("na"),
      checked: tAnswers("checked"),
      unchecked: tAnswers("unchecked"),
      signed: tAnswers("signed"),
      photos: (count) => tAnswers("photos", { count: String(count) }),
    },
    naShort: tAnswers("naShort"),
    table: {
      number: t("number"),
      moment: t("moment"),
      note: t("note"),
      score: t("score"),
      signer: t("signer"),
      criterion: t("criterion"),
      editedMark: t("editedMark"),
      editsLegend: t("editsLegend"),
      editItemRow: ({ number, name, moment }) => t("editItemRow", { number: String(number), name, moment }),
      editItemDay: ({ day, name, moment }) => t("editItemDay", { day: String(day), name, moment }),
      daysLegend: t("daysLegend"),
      signersLegend: t("signersLegend"),
    },
    period: tExport("period"),
    sheetName: tExport("sheetName"),
    empty: tExport("empty"),
    noRecords: tExport("noRecords"),
  };
}

const CONTENT_TYPE: Record<OwnJournalExportFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/** Файл месяца: `records` — записи, которые читатель вправе видеть (месяц режется здесь). */
export async function ownJournalMonthFileResponse(input: {
  format: OwnJournalExportFormat;
  organizationName: string;
  journal: { title: string; definition: unknown; sheet: OwnJournalSheetSettings };
  records: readonly OwnJournalRecord[];
  monthKey: string;
  /** Месяц ещё идёт — «Окончен» в шапке пуст. */
  monthOpen: boolean;
  timeZone: string;
  frequency: string;
  words: OwnJournalReaderWords;
}): Promise<Response> {
  const { journal, words } = input;
  const sheet = ownJournalMonthSheet({
    structure: journal.definition,
    scoring: ownJournalScoring(journal.sheet),
    records: input.records,
    monthKey: input.monthKey,
    timeZone: input.timeZone,
    labels: words.labels,
    naShort: words.naShort,
  });
  const table = ownJournalExportTable({ form: journal.sheet.form, ...sheet, timeZone: input.timeZone, words: words.table });
  if (table.widths.length > 0 && sheet.records === 0) table.notes.unshift(words.noRecords);
  const file = {
    organization: input.organizationName,
    title: journal.title,
    monthKey: input.monthKey,
    monthOpen: input.monthOpen,
    frequency: input.frequency,
    table,
    locale: words.locale,
    emptyText: words.empty,
    words: { period: words.period, sheetName: words.sheetName },
  };
  const body = input.format === "xlsx" ? await ownJournalWorkbook(file) : ownJournalPdf(file).buffer;
  const name = ownJournalExportFileName(journal.title, input.monthKey, input.format);
  return new Response(body as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": CONTENT_TYPE[input.format],
      "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.full)}`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
