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
  // «Списком», но без единого журнала (журнал перенесли на другую должность
  // со стороны журнала) — как без должности, а не «ничего» (ревью 2026-12-16).
  if (position.codes.length === 0) return { kind: "list", codes: [...DEFAULT_POSITION_JOURNAL_CODES] };
  return { kind: "list", codes: [...position.codes] };
}

/**
 * Что написать про журналы в строке должности (2026-12-17): «авто», «по
 * умолчанию» — «списком» без единого журнала люди видят гигиену и медкнижки
 * (`followedPositionJournals`), — или число отмеченных. `journalsAuto` — уже
 * с учётом старых должностей (`isPositionJournalsAuto`).
 */
export function positionJournalsLabel(position: { journalsAuto: boolean; journalCodes: readonly string[] }): "auto" | "default" | "list" {
  if (position.journalsAuto) return "auto";
  return position.journalCodes.length === 0 ? "default" : "list";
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

export type PositionJournalsChange =
  | { ok: true; journalCodes?: string[]; journalsAuto?: boolean }
  | { ok: false; error: "required" };

/**
 * Журналы, которые окно должности шлёт серверу (2026-12-16). «Автоматически»
 * включили — уходит только флаг: все журналы, включая новые. Выключено —
 * отмеченные журналы, хотя бы один. Комиссии журналы не нужны: новая — с
 * пустым списком, правка — ничего. Правка шлёт только изменение; выключенные
 * в организации журналы должности остаются за ней.
 */
export function positionJournalsChange(input: {
  creating: boolean;
  categoryKey: string;
  /** Журналы должности до правки, включая выключенные в организации. */
  saved: readonly string[];
  /** «Автоматически» до правки (у старой должности без журналов — да). */
  savedAuto: boolean;
  /** «Автоматически» в окне. */
  auto: boolean;
  /** Отмеченные в окне (там только включённые журналы). */
  picked: readonly string[];
  enabled: ReadonlySet<string>;
}): PositionJournalsChange {
  const picked = [...new Set(input.picked)];
  if (input.categoryKey === "commission") return input.creating ? { ok: true, journalCodes: [] } : { ok: true };
  if (input.creating) {
    if (input.auto) return { ok: true, journalsAuto: true };
    return picked.length > 0 ? { ok: true, journalsAuto: false, journalCodes: picked } : { ok: false, error: "required" };
  }
  if (input.auto) return input.savedAuto ? { ok: true } : { ok: true, journalsAuto: true };
  if (!input.savedAuto) {
    const visibleSaved = input.saved.filter((code) => input.enabled.has(code));
    const unchanged = visibleSaved.length === picked.length && picked.every((code) => visibleSaved.includes(code));
    if (unchanged) return { ok: true };
  }
  if (picked.length === 0) return { ok: false, error: "required" };
  const hidden = input.saved.filter((code) => !input.enabled.has(code) && !picked.includes(code));
  return { ok: true, journalsAuto: false, journalCodes: [...picked, ...hidden] };
}

/** Ответ сервера на пустой список без «Автоматически» (код `journals-required`). */
export const POSITION_JOURNALS_REQUIRED_ERROR = "Отметьте хотя бы один журнал или включите «Автоматически»";

export type PositionJournalsRequest =
  | { action: "none" }
  | { action: "auto" }
  | { action: "write"; codes: string[] }
  | { action: "keep" }
  | { action: "required" };

/**
 * Что делает сервер с журналами должности по запросу (`journalsAuto`,
 * очищенные `codes`): «авто» — флаг, строки должности остаются; список —
 * ровно эти журналы; «выключить» без списка — только если у должности уже
 * есть журналы (они и остаются). Пустой список без «авто» не сохраняем:
 * люди должности остались бы без журналов.
 */
export function positionJournalsRequest(input: {
  journalsAuto?: boolean;
  codes?: readonly string[];
  currentCodes: readonly string[];
}): PositionJournalsRequest {
  if (input.journalsAuto === true) return { action: "auto" };
  if (input.codes && input.codes.length > 0) return { action: "write", codes: [...input.codes] };
  if (input.codes) return { action: "required" };
  if (input.journalsAuto === false) return input.currentCodes.length > 0 ? { action: "keep" } : { action: "required" };
  return { action: "none" };
}

/**
 * Журналы, которые новый человек получает от должности при найме: у
 * «авто»-должности — никаких (он идёт за должностью и видит все журналы),
 * иначе её строки.
 */
export function positionGrantCodes(position: { journalsAuto: boolean | null } | null, codes: readonly string[]): string[] {
  return position?.journalsAuto === true ? [] : [...codes];
}
