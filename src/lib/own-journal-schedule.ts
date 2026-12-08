import type { ChecklistAssignmentFrequency, ChecklistPeriodStatus } from "./checklist-assignments";

/**
 * Расписание своего журнала (2026-12-08). Расписание — это назначение
 * (`ChecklistAssignment`) на шаблон-журнал: кто, как часто, до какого часа.
 * Здесь чистые решения поверх периодов назначений: к какому расписанию
 * относится новая запись, какой у журнала статус «сегодня», как расписание
 * звучит словами на листе, тексты напоминания и сообщения о нарушении.
 */

const OPEN: readonly ChecklistPeriodStatus[] = ["pending", "overdue"];

export type ScheduleCandidate = {
  id: string;
  dueTime: string;
  /** Статус периода сегодня. */
  status: ChecklistPeriodStatus;
  /** Человек — получатель расписания. */
  mine: boolean;
  /** Расписание на точках области человека. */
  inArea: boolean;
};

/**
 * К какому расписанию относится новая запись. Своё незакрытое на сегодня —
 * первым; руководителю, который сам не получатель, — незакрытое в его
 * области (он заполняет за точку). Среди подходящих — с более ранним сроком.
 * Закрытое на сегодня расписание вторую запись не забирает.
 */
export function pickScheduleForRecord(candidates: readonly ScheduleCandidate[], viewer: { manager: boolean }): string | null {
  const open = candidates.filter((item) => OPEN.includes(item.status));
  const byTime = (list: ScheduleCandidate[]) => [...list].sort((a, b) => a.dueTime.localeCompare(b.dueTime) || a.id.localeCompare(b.id))[0]?.id ?? null;
  const mine = byTime(open.filter((item) => item.mine));
  if (mine) return mine;
  return viewer.manager ? byTime(open.filter((item) => item.inArea)) : null;
}

export type JournalTodayStatus = "overdue" | "pending" | "done";
export type JournalToday = { status: JournalTodayStatus; dueTime: string };

/**
 * Статус журнала сегодня по расписаниям человека: худший побеждает
 * (просрочено → ждёт → заполнено), срок — самый ранний среди таких.
 * Нет периода сегодня (или расписание на паузе) — `null`.
 */
export function journalTodayStatus(rows: readonly { status: ChecklistPeriodStatus; dueTime: string; active: boolean }[]): JournalToday | null {
  for (const status of ["overdue", "pending", "done"] as const) {
    const times = rows.filter((row) => row.active && row.status === status).map((row) => row.dueTime).sort();
    if (times.length > 0) return { status, dueTime: times[0] };
  }
  return null;
}

export type ScheduleWords = {
  daily: (time: string) => string;
  weekly: (weekday: number, time: string) => string;
  monthly: (day: number, time: string) => string;
};

/**
 * Расписание словами для шапки листа: «Каждый день до 10:00». Несколько
 * разных расписаний — через «; », одинаковые (по точкам) — один раз.
 */
export function scheduleSummary(
  rows: readonly { frequency: ChecklistAssignmentFrequency | string; weekday: number | null; monthDay: number | null; dueTime: string; active: boolean }[],
  words: ScheduleWords,
): string {
  const phrases: string[] = [];
  for (const row of rows) {
    if (!row.active) continue;
    const phrase =
      row.frequency === "daily"
        ? words.daily(row.dueTime)
        : row.frequency === "weekly" && row.weekday
          ? words.weekly(row.weekday, row.dueTime)
          : row.frequency === "monthly" && row.monthDay
            ? words.monthly(row.monthDay, row.dueTime)
            : "";
    if (phrase && !phrases.includes(phrase)) phrases.push(phrase);
  }
  return phrases.slice(0, 3).join("; ");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Страница журнала; `fill` — сразу открыть заполнение. */
export function ownJournalPath(journalId: string, fill = false): string {
  return `/journals/own/${journalId}${fill ? "?fill=1" : ""}`;
}

/** Текст напоминания в Telegram (HTML, по-русски — как у соседних кронов). */
export function ownJournalReminderMessage(input: { title: string; dueTime: string; overdue: boolean }): string {
  return [
    `📒 <b>Журнал: ${escapeHtml(input.title)}</b>`,
    input.overdue ? `Срок был сегодня до ${input.dueTime} — записи ещё нет.` : `Сегодня до ${input.dueTime} нужно сделать запись.`,
    "",
    "Нажмите «Открыть журнал» и заполните.",
  ].join("\n");
}

export const VIOLATION_NOTICE_LINES = 5;

export type ViolationNoticePerson = { id: string; telegramChatId: string | null };

export type ViolationNotice =
  | { send: { userId: string; chatId: string }[]; text: string; path: string }
  | { skip: "not-completed" | "no-violations" | "no-recipients" };

/**
 * Кому и что написать о нарушении в записи журнала. Адресат — человек из
 * расписания («кому сообщать»); не выбран или без Telegram — руководители
 * области записи. Автору записи не пишем: он нарушение видел сам; так же и
 * тому, кто запись исправил (`skipUserId`).
 */
export function ownJournalViolationNotice(input: {
  record: { journalId: string; title: string; status: string; completedById: string | null; completedByName: string | null };
  violations: readonly { title: string; value: string }[];
  reportTo: ViolationNoticePerson | null;
  managers: readonly ViolationNoticePerson[];
  skipUserId?: string | null;
}): ViolationNotice {
  const { record, violations } = input;
  if (record.status !== "completed") return { skip: "not-completed" };
  if (violations.length === 0) return { skip: "no-violations" };
  const reachable = (person: ViolationNoticePerson) =>
    !!person.telegramChatId?.trim() && person.id !== record.completedById && person.id !== (input.skipUserId ?? null);
  const chosen = input.reportTo && reachable(input.reportTo) ? [input.reportTo] : input.managers.filter(reachable);
  const send = [...new Map(chosen.map((person) => [person.id, { userId: person.id, chatId: person.telegramChatId!.trim() }])).values()];
  if (send.length === 0) return { skip: "no-recipients" };
  const shown = violations.slice(0, VIOLATION_NOTICE_LINES);
  const rest = violations.length - shown.length;
  return {
    send,
    path: ownJournalPath(record.journalId),
    text: [
      `⚠️ <b>Нарушение в журнале: ${escapeHtml(record.title)}</b>`,
      `Заполнил(а): ${escapeHtml(record.completedByName || "—")}`,
      ...shown.map((item) => `• ${escapeHtml(item.title)}${item.value ? `: ${escapeHtml(item.value)}` : ""}`),
      ...(rest > 0 ? [`…и ещё ${rest}`] : []),
    ].join("\n"),
  };
}
