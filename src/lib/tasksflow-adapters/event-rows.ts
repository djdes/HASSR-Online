/**
 * Запись событийных журналов из задачи TasksFlow (тот же адаптер пишет из
 * бота MAX и QR журнала) — без перезаписи чужих строк (2026-11-26).
 *
 * Ключ записи журнала — (документ, сотрудник, `date`). Адаптеры событийных
 * журналов (мойка оборудования, дезинфекция/дератизация) писали upsert на
 * полночь дня: вторая мойка того же мойщика заменяла первую и сбрасывала
 * отметку контролёра, повторная запись мероприятия сбрасывала «принял».
 * Теперь каждое событие — новая строка на свободной секунде того же дня
 * (сайт показывает строки по своим полям даты и времени, `date` лишь ключ).
 *
 * Чек-лист уборки и проветривания — одна строка в день: новая отметка
 * объединяется с уже отмеченными процедурами.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  normalizeCleaningVentilationEntryData,
  type CleaningVentilationChecklistEntryData,
} from "@/lib/cleaning-ventilation-checklist-document";

const SECOND_MS = 1000;
const DAY_MS = 86_400_000;

/**
 * Первая свободная метка времени дня `todayKey` (UTC): полночь, как писали
 * раньше, затем следующие секунды.
 */
export function freeEventDate(todayKey: string, taken: ReadonlyArray<Date>): Date {
  const start = new Date(`${todayKey}T00:00:00.000Z`).getTime();
  const used = new Set(taken.map((date) => date.getTime()));
  for (let time = start; time < start + DAY_MS; time += SECOND_MS) {
    if (!used.has(time)) return new Date(time);
  }
  throw new Error(`No free entry slot on ${todayKey}`);
}

function cellText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/** Та же запись: совпадают поля, которые вводит сотрудник (повтор отправки). */
export function isSameEvent(existing: unknown, next: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) return false;
  const record = existing as Record<string, unknown>;
  return keys.every((key) => cellText(record[key]) === cellText(next[key]));
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "P2002");
}

/**
 * Новая строка событийного журнала за день. true — событие в журнале
 * (записано сейчас или уже было: повтор отправки той же записи).
 */
export async function appendEventEntry(input: {
  documentId: string;
  employeeId: string;
  todayKey: string;
  data: Record<string, unknown>;
  /** Поля, которые вводит сотрудник: по ним повтор узнаётся как та же запись. */
  sameEventKeys: ReadonlyArray<string>;
  /** Завершение без значений (опрос статуса задачи): при записи за день — ничего не добавляем. */
  valueless: boolean;
}): Promise<boolean> {
  const dayStart = new Date(`${input.todayKey}T00:00:00.000Z`);
  if (Number.isNaN(dayStart.getTime())) return false;
  const existing = await db.journalDocumentEntry.findMany({
    where: {
      documentId: input.documentId,
      employeeId: input.employeeId,
      date: { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) },
    },
    select: { date: true, data: true },
  });
  if (input.valueless && existing.length > 0) return false;
  if (existing.some((entry) => isSameEvent(entry.data, input.data, input.sameEventKeys))) return true;
  const taken = existing.map((entry) => entry.date);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const date = freeEventDate(input.todayKey, taken);
    try {
      await db.journalDocumentEntry.create({
        data: {
          documentId: input.documentId,
          employeeId: input.employeeId,
          date,
          data: input.data as Prisma.InputJsonValue,
        },
      });
      return true;
    } catch (error) {
      // Параллельная запись заняла ту же секунду — берём следующую.
      if (!isUniqueViolation(error)) throw error;
      taken.push(date);
    }
  }
  return false;
}

type ChecklistProcedures = CleaningVentilationChecklistEntryData["procedures"];

/**
 * Запись дня чек-листа после отметки в задаче: отмеченные процедуры и их
 * времена добавляются к уже отмеченным (форма задачи не знает, что
 * отмечено раньше, — снятая галка не значит «не делали»), остальные поля
 * записи остаются. null — нового ничего, запись не нужна.
 */
export function mergeChecklistProcedures(
  previous: unknown,
  ticked: ChecklistProcedures,
  employeeId: string
): Record<string, unknown> | null {
  const record =
    previous && typeof previous === "object" && !Array.isArray(previous) ? (previous as Record<string, unknown>) : null;
  const real = record && Object.keys(record).some((key) => key !== "_autoSeeded") ? record : null;
  if (!real) return { procedures: { ...ticked }, responsibleUserId: employeeId };

  const before = normalizeCleaningVentilationEntryData(real).procedures;
  const procedures: ChecklistProcedures = { ...before };
  let changed = false;
  for (const [id, times] of Object.entries(ticked) as Array<[keyof ChecklistProcedures, string[]]>) {
    const had = before[id];
    const union = had ? [...had, ...times.filter((time) => !had.includes(time))] : [...times];
    if (!had || union.length !== had.length) changed = true;
    procedures[id] = union;
  }
  if (!changed) return null;
  // Ответственный строки, выбранный на сайте, остаётся — он печатается в бланке.
  const responsibleUserId =
    typeof real.responsibleUserId === "string" && real.responsibleUserId ? real.responsibleUserId : employeeId;
  const next: Record<string, unknown> = { ...real, procedures, responsibleUserId };
  delete next._autoSeeded;
  return next;
}
