import { ACTIVE_JOURNAL_CATALOG, type JournalCatalogItem } from "./journal-catalog";
import { CHECKLIST_CODE } from "./custom-checklists";
import { sortJournalsByName } from "./journal-sort";

// The constructor has its own templates rather than a regulatory grid form.
// Include it in employee grants without changing the regulatory/tariff catalog.
export const JOURNAL_ACCESS_CATALOG: readonly JournalCatalogItem[] = [
  ...ACTIVE_JOURNAL_CATALOG,
  { code: CHECKLIST_CODE, name: "Конструктор чек-листов" },
];

/**
 * Журналы, которые выбирают должности (окно должности, `/api/positions*`):
 * только журналы с шаблоном в базе — строки должности ссылаются на шаблон.
 * Конструктор чек-листов выдают человеку («Доступ к журналам»), не должности.
 */
const POSITION_JOURNAL_CATALOG: readonly JournalCatalogItem[] = ACTIVE_JOURNAL_CATALOG;

/** Коды журналов, которые сервер принимает для должности. */
export const POSITION_JOURNAL_CODES: ReadonlySet<string> = new Set(POSITION_JOURNAL_CATALOG.map((item) => item.code));

/** Список окна должности: без выключенных в организации, по алфавиту. */
export function positionJournalOptions(disabledCodes: ReadonlySet<string>): { code: string; name: string }[] {
  return sortJournalsByName(
    POSITION_JOURNAL_CATALOG.filter((item) => !disabledCodes.has(item.code)),
    (item) => item.name
  ).map((item) => ({ code: item.code, name: item.name }));
}
