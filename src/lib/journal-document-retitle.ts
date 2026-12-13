/**
 * Автоназвание документа вслед за сменой его периода.
 *
 * ПОЧЕМУ: документ получает название «Журнал — ноябрь 2026»
 * (`buildDocumentAutoTitle`). Когда период потом меняли в настройках
 * документа, название оставалось прежним — у клиента документ за ноябрь
 * назывался «декабрь» (2026-12-13). Сервер при смене дат подменяет период
 * в названии, если название — автоназвание СТАРОГО периода. Своё название
 * человека не трогаем.
 *
 * Имя журнала не сверяем: окна создания подставляют то имя шаблона, то
 * свою константу, то перевод. Признак автоназвания — хвост «— <период>»
 * ровно по старым датам (с суффиксом уникальности « (2)» или без).
 */
import {
  formatJournalPeriodLabel,
  getDocumentTitlePeriod,
} from "@/lib/journal-document-title";
import {
  resolveJournalPeriod,
  type JournalPeriodOverrideMap,
} from "@/lib/journal-period";

export type DocumentPeriod = { dateFrom: string; dateTo: string };

const NAME_SEPARATOR = " — ";
/** Разделитель прежнего формата автосоздания: «Журнал · Ноябрь 2026, с 1 по 15». */
const LEGACY_SEPARATOR = " · ";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const RU_MONTHS = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];

/** Период автоназвания по типу журнала: «ноябрь 2026», «1–15 ноября 2026», «2026 год». */
export function documentTitlePeriodLabel(
  templateCode: string,
  period: DocumentPeriod,
  overrides?: JournalPeriodOverrideMap
): string {
  const titlePeriod = getDocumentTitlePeriod(templateCode, period, overrides);
  return titlePeriod
    ? formatJournalPeriodLabel(titlePeriod.dateFrom, titlePeriod.dateTo)
    : "";
}

/**
 * Меняет период в конце названия: «Журнал — 1–15 декабря 2026 (2)» →
 * «Журнал — декабрь 2026 (2)». `oldLabels` — все формы старого периода,
 * которыми могло кончаться автоназвание. Прежний разделитель « · »
 * заменяется нынешним « — ». Название без старого периода в конце
 * возвращается как есть.
 */
export function replaceTitlePeriod(
  title: string,
  oldLabels: readonly string[],
  newLabel: string
): string {
  const match = /^(.*?)( \(\d+\))?$/.exec(title);
  const body = match?.[1] ?? title;
  const suffix = match?.[2] ?? "";
  // Длинные формы первыми: «1–15 ноября 2026» не должна съесть «ноября 2026».
  const labels = [...new Set(oldLabels.filter(Boolean))].sort((a, b) => b.length - a.length);
  for (const label of labels) {
    for (const separator of [NAME_SEPARATOR, LEGACY_SEPARATOR]) {
      const tail = `${separator}${label}`;
      if (!body.endsWith(tail)) continue;
      const name = body.slice(0, -tail.length);
      if (!name.trim()) continue;
      return `${newLabel ? `${name}${NAME_SEPARATOR}${newLabel}` : name}${suffix}`;
    }
  }
  return title;
}

/** Подписи периода, которыми писало автосоздание раньше (`journal-period.ts`). */
function legacyLabels(
  templateCode: string,
  dateFrom: string,
  overrides?: JournalPeriodOverrideMap
): string[] {
  const at = new Date(`${dateFrom}T00:00:00.000Z`);
  if (!Number.isFinite(at.getTime())) return [];
  const labels = [
    resolveJournalPeriod(templateCode, at, overrides).label,
    resolveJournalPeriod(templateCode, at).label,
  ];
  // Самый старый формат — полумесяц без года: «Ноябрь с 1 по 15».
  const month = RU_MONTHS[at.getUTCMonth()];
  const lastDay = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  labels.push(at.getUTCDate() <= 15 ? `${month} с 1 по 15` : `${month} с 16 по ${lastDay}`);
  return labels;
}

/** Все формы старого периода, которыми могло кончаться автоназвание. */
function oldPeriodLabels(
  templateCode: string,
  period: DocumentPeriod,
  overrides?: JournalPeriodOverrideMap
): string[] {
  return [
    documentTitlePeriodLabel(templateCode, period, overrides),
    documentTitlePeriodLabel(templateCode, period),
    formatJournalPeriodLabel(period.dateFrom, period.dateTo),
    ...legacyLabels(templateCode, period.dateFrom, overrides),
  ];
}

/**
 * Название документа после смены периода `oldPeriod` → `newPeriod`.
 * Автоназвание старого периода получает период нового; любое другое
 * название (своё, пустое, у бессрочного журнала) — без изменений.
 */
export function retitleForPeriodChange(input: {
  templateCode: string;
  title: string;
  oldPeriod: DocumentPeriod;
  newPeriod: DocumentPeriod;
  overrides?: JournalPeriodOverrideMap;
}): string {
  const { templateCode, title, overrides } = input;
  const oldPeriod = {
    dateFrom: input.oldPeriod.dateFrom.slice(0, 10),
    dateTo: input.oldPeriod.dateTo.slice(0, 10),
  };
  const newPeriod = {
    dateFrom: input.newPeriod.dateFrom.slice(0, 10),
    dateTo: input.newPeriod.dateTo.slice(0, 10),
  };
  if (!title.trim()) return title;
  if (![oldPeriod.dateFrom, oldPeriod.dateTo, newPeriod.dateFrom, newPeriod.dateTo].every((day) => ISO_DAY.test(day))) {
    return title;
  }
  if (oldPeriod.dateFrom === newPeriod.dateFrom && oldPeriod.dateTo === newPeriod.dateTo) {
    return title;
  }
  const newLabel = documentTitlePeriodLabel(templateCode, newPeriod, overrides);
  // Бессрочный журнал периода в названии не имеет — нечего менять.
  if (!newLabel) return title;
  return replaceTitlePeriod(title, oldPeriodLabels(templateCode, oldPeriod, overrides), newLabel);
}

/**
 * Название документа из ответа PATCH `/api/journal-documents/[id]`
 * (`{ document: { title } }`). Сервер мог сменить период в автоназвании —
 * окно настроек показывает его название, а не то, что отправляло.
 */
export function serverDocumentTitle(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const document = (result as { document?: unknown }).document;
  if (!document || typeof document !== "object") return null;
  const title = (document as { title?: unknown }).title;
  return typeof title === "string" ? title : null;
}
