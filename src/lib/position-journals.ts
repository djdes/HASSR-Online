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

/**
 * Можно ли выдать человеку задачу журнала, распределённого по должностям:
 * его должность отмечена или это гигиена / медкнижки у человека
 * ненастроенной должности (`keepsDefaultJournalTasks`). Нет человека среди
 * активных — нельзя.
 */
export function mayTakeJournalTask(
  user: { journalAccessMigrated: boolean; jobPositionId: string | null } | undefined,
  templateCode: string,
  allowedPositionIds: ReadonlySet<string>,
  configuredPositionIds: ReadonlySet<string>
): boolean {
  if (!user) return false;
  if (user.jobPositionId !== null && allowedPositionIds.has(user.jobPositionId)) return true;
  return keepsDefaultJournalTasks(user, templateCode, configuredPositionIds);
}

/**
 * «Автоматически выдавать доступ ко всем журналам» (2026-12-16): явный флаг
 * должности, а у старой должности (`null`) — пока у неё нет ни одной строки
 * журналов (вариант «а» владельца: ненастроенные должности видят всё).
 */
export function isPositionJournalsAuto(journalsAuto: boolean | null | undefined, rowCount: number): boolean {
  return journalsAuto ?? rowCount === 0;
}

export type FollowedJournals = { kind: "all" } | { kind: "list"; codes: string[] };

/**
 * Журналы человека без личного списка — по его должности: «авто» — все,
 * отмеченные — только они, без должности — гигиена и медкнижки (как у новой
 * должности). Раньше такой человек видел все журналы.
 */
export function followedPositionJournals(position: { journalsAuto: boolean | null; codes: string[] } | null): FollowedJournals {
  if (!position) return { kind: "list", codes: [...DEFAULT_POSITION_JOURNAL_CODES] };
  if (isPositionJournalsAuto(position.journalsAuto, position.codes.length)) return { kind: "all" };
  return { kind: "list", codes: [...position.codes] };
}

/** Гигиена или медкнижки — журналы, которые новая должность получает сразу. */
export function isDefaultPositionJournal(templateCode: string): boolean {
  return DEFAULT_CODES.has(templateCode);
}

/**
 * Условие выборки людей журнала по должностям, для запроса в базу: люди
 * отмеченных должностей, а у гигиены и медкнижек ещё и люди ненастроенных
 * должностей (то же правило, что `keepsDefaultJournalTasks`).
 * `configuredPositionIds` — должности организации с хоть одним журналом.
 */
export function positionJournalUserWhere(
  templateCode: string,
  allowedPositionIds: readonly string[],
  configuredPositionIds: readonly string[]
) {
  const byPosition = { jobPositionId: { in: [...allowedPositionIds] } };
  if (!DEFAULT_CODES.has(templateCode)) return byPosition;
  return {
    OR: [
      byPosition,
      { journalAccessMigrated: false, jobPositionId: null },
      { journalAccessMigrated: false, jobPositionId: { notIn: [...configuredPositionIds] } },
    ],
  };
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

/**
 * Что отмечено при открытии окна должности: у новой (`saved = null`) —
 * гигиена и медкнижки, у существующей — её журналы. Только включённые в
 * организации: выключенных в окне нет, и счётчик «выбрано N» не врёт.
 */
export function initialPositionJournalPick(saved: readonly string[] | null, enabled: ReadonlySet<string>): string[] {
  const source: readonly string[] = saved ?? DEFAULT_POSITION_JOURNAL_CODES;
  return source.filter((code) => enabled.has(code));
}

export type PositionJournalsChange = { ok: true; journalCodes?: string[] } | { ok: false; error: "required" };

/**
 * Журналы, которые окно должности шлёт серверу. Новая должность — что
 * отмечено (пусто: её люди видят все журналы), комиссия — ничего. Правка —
 * только изменение; выключенные в организации журналы должности остаются за
 * ней. Снять все журналы у настроенной должности нельзя: её люди перестали
 * бы видеть журналы, а сервер такой запрос всё равно отклонит.
 */
export function positionJournalsChange(input: {
  creating: boolean;
  categoryKey: string;
  /** Журналы должности до правки, включая выключенные в организации. */
  saved: readonly string[];
  /** Отмеченные в окне (там только включённые журналы). */
  picked: readonly string[];
  enabled: ReadonlySet<string>;
}): PositionJournalsChange {
  const picked = [...new Set(input.picked)];
  if (input.creating) return { ok: true, journalCodes: input.categoryKey === "commission" ? [] : picked };
  if (input.categoryKey === "commission") return { ok: true };
  const visibleSaved = input.saved.filter((code) => input.enabled.has(code));
  const unchanged = visibleSaved.length === picked.length && picked.every((code) => visibleSaved.includes(code));
  if (unchanged) return { ok: true };
  if (picked.length === 0) return { ok: false, error: "required" };
  const hidden = input.saved.filter((code) => !input.enabled.has(code) && !picked.includes(code));
  return { ok: true, journalCodes: [...picked, ...hidden] };
}
