/**
 * Период вручную созданного документа — по настройкам организации.
 *
 * ПОЧЕМУ: в «Настройки → Периоды журналов» организация задаёт, на какой
 * срок заводится документ (гигиена — на месяц вместо полумесяца, уборка —
 * на день и т. д.). Ночное автосоздание это учитывало, а ручное — нет:
 * два десятка окон создания считали период по стандарту, и документ
 * назывался «… — 1–15 декабря 2026», хотя журнал ведут помесячно
 * (владелец, 2026-12-13).
 *
 * Окна создания на странице журнала знают настройку сами (её кладёт
 * сервер страницы в `CurrentJournalProvider`). Эта функция — страховка на
 * сервере для всех остальных путей: если пришёл РОВНО стандартный период
 * журнала, а у организации для журнала задан свой, документ заводится
 * на период организации, и период в автоназвании меняется вместе с ним.
 * Период, который человек выбрал руками (не совпадает со стандартным),
 * не трогаем.
 */
import {
  resolveJournalPeriodForDate,
  type JournalPeriodOverrideMap,
} from "@/lib/journal-period";
import {
  documentTitlePeriodLabel,
  replaceTitlePeriod,
} from "@/lib/journal-document-retitle";

export type CreatedPeriod = { dateFrom: string; dateTo: string; title: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Меняет период в автоназвании: «Журнал — 1–15 декабря 2026 (2)» →
 * «Журнал — декабрь 2026 (2)». Своё название человека (без старого
 * периода в конце) возвращается как есть.
 */
function retitle(title: string, oldLabel: string, newLabel: string): string {
  if (!oldLabel) return title;
  return replaceTitlePeriod(title, [oldLabel], newLabel);
}

export function alignCreatedPeriodWithOrgSettings(input: {
  templateCode: string;
  dateFrom: string;
  dateTo: string;
  title: string;
  overrides: JournalPeriodOverrideMap;
  /** «Сегодня» в поясе организации, `YYYY-MM-DD`. */
  todayKey: string;
}): CreatedPeriod {
  const unchanged = { dateFrom: input.dateFrom, dateTo: input.dateTo, title: input.title };
  if (!input.overrides[input.templateCode]) return unchanged;
  const from = String(input.dateFrom).slice(0, 10);
  const to = String(input.dateTo).slice(0, 10);
  if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) return unchanged;

  const standard = resolveJournalPeriodForDate(input.templateCode, from);
  if (standard.dateFrom !== from || standard.dateTo !== to) return unchanged;

  // Стандартный период — годовой, полумесячный и т. п. — может
  // накрывать несколько периодов организации. Берём тот, где сегодня,
  // иначе — тот, где начало: «16–31 декабря» → «декабрь», а не январь.
  const anchor = input.todayKey >= from && input.todayKey <= to ? input.todayKey : from;
  const next = resolveJournalPeriodForDate(input.templateCode, anchor, input.overrides);
  if (next.dateFrom === from && next.dateTo === to) return unchanged;

  return {
    ...next,
    title: retitle(
      input.title,
      documentTitlePeriodLabel(input.templateCode, { dateFrom: from, dateTo: to }),
      documentTitlePeriodLabel(input.templateCode, next, input.overrides)
    ),
  };
}
