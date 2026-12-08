import { ownJournalForInspector, type OwnJournalSheet } from "@/lib/own-journals";
import { localMoment, monthKeyOf, parseMonthKey } from "@/lib/own-journal-sheet";

/**
 * Свои журналы на портале проверяющего («Пришла проверка», 2026-12-08): какие
 * журналы показываются, сколько в них записей за период и какие листы-месяцы
 * открываются. Чистые правила; база — в `inspector-own-journals.server.ts`.
 */

/** Часть адреса и «код» строки описи: `/inspector/<токен>/own/<id>`. */
export const INSPECTOR_OWN_PREFIX = "own/";
export const INSPECTOR_OWN_GROUP_LABEL = "Свои журналы организации";
/** Больше листов-месяцев за раз не показываем. */
export const INSPECTOR_OWN_MAX_MONTHS = 12;

export function inspectorOwnCode(journalId: string): string {
  return `${INSPECTOR_OWN_PREFIX}${journalId}`;
}

const two = (value: number) => String(value).padStart(2, "0");

/** День записи по часам организации: «ГГГГ-ММ-ДД». */
export function localDayKey(instant: Date | string, timeZone: string): string {
  const moment = localMoment(instant, timeZone);
  return moment ? `${moment.year}-${two(moment.month)}-${two(moment.day)}` : "";
}

/** Запись попадает в период проверяющего: её день (по часам организации) внутри [from, to]. */
export function recordInPeriod(completedAt: Date | string, from: string, to: string, timeZone: string): boolean {
  const key = localDayKey(completedAt, timeZone);
  return key !== "" && key >= from && key <= to;
}

/** Месяцы периода, новые сверху; не больше `limit` последних. */
export function monthKeysOfPeriod(from: string, to: string, limit = INSPECTOR_OWN_MAX_MONTHS): string[] {
  const first = parseMonthKey(from.slice(0, 7));
  const last = parseMonthKey(to.slice(0, 7));
  if (!first || !last) return [];
  const keys: string[] = [];
  let { year, month } = last;
  while ((year > first.year || (year === first.year && month >= first.month)) && keys.length < limit) {
    keys.push(`${year}-${two(month)}`);
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return keys;
}

export type InspectorOwnJournalRow = {
  id: string;
  code: string;
  name: string;
  isMandatorySanpin: false;
  isMandatoryHaccp: false;
  /** Листы журнала за период: месяцы, в которых есть записи. */
  docCount: number;
  entryCount: number;
};

/**
 * Строки описи: журналы, которые показываются проверяющему по этой ссылке
 * (`pointId = null` — ссылка на всю организацию), по названию, с числом записей
 * и листов за период. `records` — завершённые записи, уже отобранные по точке.
 */
export function inspectorOwnJournalRows(input: {
  journals: readonly { id: string; title: string; sheet: Pick<OwnJournalSheet, "buildingIds" | "inspector"> }[];
  records: readonly { templateId: string; completedAt: Date | string }[];
  pointId: string | null;
  from: string;
  to: string;
  timeZone: string;
}): InspectorOwnJournalRow[] {
  const months = new Map<string, Set<string>>();
  const entries = new Map<string, number>();
  for (const record of input.records) {
    if (!recordInPeriod(record.completedAt, input.from, input.to, input.timeZone)) continue;
    entries.set(record.templateId, (entries.get(record.templateId) ?? 0) + 1);
    const sheets = months.get(record.templateId) ?? new Set<string>();
    sheets.add(monthKeyOf(record.completedAt, input.timeZone));
    months.set(record.templateId, sheets);
  }
  return input.journals
    .filter((journal) => ownJournalForInspector(journal.sheet, input.pointId))
    .map((journal) => ({
      id: journal.id,
      code: inspectorOwnCode(journal.id),
      name: journal.title,
      isMandatorySanpin: false as const,
      isMandatoryHaccp: false as const,
      docCount: months.get(journal.id)?.size ?? 0,
      entryCount: entries.get(journal.id) ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}
