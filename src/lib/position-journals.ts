import { compareJournalNames } from "@/lib/journal-sort";

/**
 * Журналы сотрудника задаются его должностью (владелец, 2026-12-15:
 * «Доступные журналы настраиваются в должности»). Здесь — чистые правила,
 * общие для сервера и окон: набор новой должности, проверка кодов,
 * исключение для задач и строка «Журналы должности» в окнах сотрудника.
 * Запись в базу — `position-journals.server.ts`.
 */

/** Новой должности сразу отмечены гигиенический журнал и медкнижки. */
export const DEFAULT_POSITION_JOURNAL_CODES = ["hygiene", "med_books"] as const;

const DEFAULT_CODES: ReadonlySet<string> = new Set(DEFAULT_POSITION_JOURNAL_CODES);

/**
 * Журналы новой должности, когда их не выбрали явно: гигиена и медкнижки,
 * если организация их ведёт. Сторонней комиссии журналы не нужны — она
 * только подписывает бракераж.
 */
export function defaultPositionJournalCodes(categoryKey: string, disabledCodes: ReadonlySet<string>): string[] {
  if (categoryKey === "commission") return [];
  return DEFAULT_POSITION_JOURNAL_CODES.filter((code) => !disabledCodes.has(code));
}

/** Коды из запроса: без пробелов и дублей, только известные журналы. */
export function cleanJournalCodes(
  raw: readonly unknown[],
  known: ReadonlySet<string>
): { ok: true; codes: string[] } | { ok: false; unknown: string[] } {
  const codes: string[] = [];
  const unknown: string[] = [];
  for (const value of raw) {
    const code = (typeof value === "string" ? value : String(value ?? "")).trim();
    if (!code) continue;
    if (!known.has(code)) {
      if (!unknown.includes(code)) unknown.push(code);
      continue;
    }
    if (!codes.includes(code)) codes.push(code);
  }
  return unknown.length > 0 ? { ok: false, unknown } : { ok: true, codes };
}

/**
 * Задачи по гигиене и медкнижкам не пропадают у людей старых должностей.
 *
 * Маршрутизация задач читает строки должностей со стороны журнала: есть
 * хоть одна должность с журналом — задачи получают только её люди. Новая
 * должность получает гигиену и медкнижки сразу, и без этого исключения
 * сотрудники старых, ни разу не настроенных должностей (видят все журналы,
 * `journalAccessMigrated = false`) перестали бы получать эти задачи.
 */
export function keepsDefaultJournalTasks(
  user: { journalAccessMigrated: boolean; jobPositionId: string | null },
  templateCode: string,
  configuredPositionIds: ReadonlySet<string>
): boolean {
  if (!DEFAULT_CODES.has(templateCode)) return false;
  if (user.journalAccessMigrated) return false;
  return user.jobPositionId === null || !configuredPositionIds.has(user.jobPositionId);
}

/** Строка «Журналы должности»: первые названия по алфавиту и сколько ещё. */
export function positionJournalsPreview(
  codes: readonly string[],
  nameOf: (code: string) => string,
  visible = 3
): { names: string[]; more: number } {
  const names = codes.map(nameOf).sort(compareJournalNames);
  return { names: names.slice(0, visible), more: Math.max(0, names.length - visible) };
}
