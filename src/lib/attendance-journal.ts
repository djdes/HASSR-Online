/**
 * «Журналы по явкам iiko» (спецрежим, 2026-12-19): открытая явка — это
 * отметка сотрудника «вышел на смену и здоров» в гигиеническом журнале и
 * журнале здоровья, на должности явки. Чистый модуль: без БД.
 *
 * ПОЧЕМУ: сотрудник не должен делать двойную работу — открывать явку в iiko
 * и отдельно отмечаться в журнале. А автозаполнение по графику отмечало
 * «Здоров» всех, кто не в выходной, хотя на смене был не каждый.
 */
import type { Prisma } from "@prisma/client";
import { healthDecision, HEALTH_CONFIRMATIONS } from "@/lib/health-qr";

/** Смена дня, как её склеивает загрузка явок: часы, должности, приход. */
export type AttendanceShiftDay = {
  hours: number | null;
  positions: string[];
  startTime: string | null;
};

/**
 * Добавить к смене дня ещё одну явку (вторая должность, повторный приход).
 * Часы складываются (обе открытые — смена открыта), должности — без
 * повторов в порядке появления, приход — самый ранний.
 */
export function mergeAttendanceShift(
  previous: AttendanceShiftDay | null | undefined,
  next: { hours: number | null; position?: string | null; startTime?: string | null },
): AttendanceShiftDay {
  const position = next.position?.trim() ?? "";
  const startTime = next.startTime ?? null;
  if (!previous) {
    return { hours: next.hours, positions: position ? [position] : [], startTime };
  }
  const hours =
    previous.hours === null && next.hours === null ? null : Math.min((previous.hours ?? 0) + (next.hours ?? 0), 24);
  const known = new Set(previous.positions.map((item) => item.toLocaleLowerCase("ru")));
  const positions =
    position && !known.has(position.toLocaleLowerCase("ru")) ? [...previous.positions, position] : previous.positions;
  const earliest =
    previous.startTime && startTime ? (startTime < previous.startTime ? startTime : previous.startTime) : previous.startTime ?? startTime;
  return { hours, positions, startTime: earliest };
}

/** Смена из табеля, нужная плану: кто, где, когда, на какой должности. */
export type AttendanceShiftRow = {
  userId: string;
  buildingId: string | null;
  /** YYYY-MM-DD. */
  dateKey: string;
  positions: string[];
  startTime: string | null;
};

/**
 * Решение по дню объекта документа:
 *   • fallback — явкам этот день не доверяем (объект не ведётся по явкам или
 *     загрузка за прошедший день не прошла): прежнее автозаполнение;
 *   • live — сегодня: отмечаем тех, кто открыл явку, остальных не трогаем;
 *   • final — прошедший день с явками: без явки — не работал.
 */
export type AttendanceDayState = "fallback" | "live" | "final";

export type AttendanceOnShift = { positions: string[]; startTime: string | null };

export type AttendanceDay = {
  state: AttendanceDayState;
  /** Кто на смене на объекте документа: id → должности и приход. */
  onShift: Map<string, AttendanceOnShift>;
};

export type AttendancePlan = Map<string, AttendanceDay>;

/** Сколько дней назад у объекта должна быть хоть одна явка, чтобы он «вёлся по явкам». */
export const ATTENDANCE_COVERAGE_DAYS = 35;

/**
 * План по датам документа. `shifts` — смены организации на эти даты (все
 * объекты), `coveredBuilding` — были ли у объекта документа явки за
 * {@link ATTENDANCE_COVERAGE_DAYS} дней до даты. Документ без объекта — на
 * смене все, у кого смена на любом объекте.
 */
export function buildAttendancePlan(input: {
  buildingId: string | null;
  dateKeys: readonly string[];
  todayKey: string;
  shifts: readonly AttendanceShiftRow[];
  coveredBuilding: (dateKey: string) => boolean;
}): AttendancePlan {
  const plan: AttendancePlan = new Map();
  for (const dateKey of input.dateKeys) {
    if (dateKey > input.todayKey) continue;
    const ofDay = input.shifts.filter((shift) => shift.dateKey === dateKey);
    const onShift = new Map<string, AttendanceOnShift>();
    for (const shift of ofDay) {
      if (input.buildingId && shift.buildingId !== input.buildingId) continue;
      // Две явки на разных объектах (документ без объекта) — одна отметка
      // со всеми должностями.
      const previous = onShift.get(shift.userId) ?? { positions: [], startTime: null };
      let merged = mergeAttendanceShift({ hours: null, ...previous }, { hours: null, startTime: shift.startTime });
      for (const position of shift.positions) merged = mergeAttendanceShift(merged, { hours: null, position });
      onShift.set(shift.userId, { positions: merged.positions, startTime: merged.startTime });
    }
    let state: AttendanceDayState;
    if (!input.coveredBuilding(dateKey)) state = "fallback";
    else if (dateKey === input.todayKey) state = "live";
    else state = ofDay.length > 0 ? "final" : "fallback";
    plan.set(dateKey, { state, onShift });
  }
  return plan;
}

/** Решение по ячейке сотрудника за день. */
export type AttendanceCell =
  | { kind: "fallback" }
  | { kind: "skip" }
  | { kind: "absent" }
  | { kind: "present"; positions: string[]; startTime: string | null };

export function attendanceCell(plan: AttendancePlan | undefined, employeeId: string, dateKey: string): AttendanceCell {
  const day = plan?.get(dateKey);
  if (!day || day.state === "fallback") return { kind: "fallback" };
  const shift = day.onShift.get(employeeId);
  if (shift) return { kind: "present", positions: shift.positions, startTime: shift.startTime };
  return day.state === "live" ? { kind: "skip" } : { kind: "absent" };
}

export const ATTENDANCE_SOURCE = "iiko";

/**
 * Отметка дня по явке — та же, что ставит сам сотрудник по QR «Гигиена и
 * здоровье» со всеми тремя подписями: в гигиене «Здоров» (и подписи
 * бланка Приложения №1), в журнале здоровья — «подписано». Плюс должности
 * явки и время прихода.
 */
export function attendanceEntryData(
  templateCode: string,
  shift: { positions: readonly string[]; startTime: string | null },
): Prisma.InputJsonObject {
  const decision = healthDecision(HEALTH_CONFIRMATIONS.map((item) => item.key));
  const stamp: Prisma.InputJsonObject = {
    confirmations: decision.confirmations,
    source: ATTENDANCE_SOURCE,
    ...(shift.startTime ? { confirmedAt: shift.startTime } : {}),
    ...(shift.positions.length > 0 ? { positions: [...shift.positions] } : {}),
  };
  if (templateCode === "health_check") return { ...decision.health, ...stamp };
  return { ...decision.hygiene, ...stamp };
}

/** Должности явки из отметки дня; нет — пусто. */
export function entryPositions(data: unknown): string[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const positions = (data as { positions?: unknown }).positions;
  return Array.isArray(positions)
    ? positions.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

/**
 * Должность строки сотрудника в журнале за период: должности его явок по
 * порядку, через запятую. Явок с должностью нет — null (остаётся карточка).
 */
export function attendancePositionLabel(entries: ReadonlyArray<{ data: unknown }>): string | null {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    for (const position of entryPositions(entry.data)) {
      const key = position.toLocaleLowerCase("ru");
      if (!seen.has(key)) seen.set(key, position);
    }
  }
  return seen.size > 0 ? [...seen.values()].join(", ") : null;
}

/**
 * Пользователи с должностью строки по явкам периода — для экрана и печати
 * гигиены и журнала здоровья. Сотрудник без явок с должностью — как был.
 */
export function withAttendancePositions<T extends { id: string; positionTitle?: string | null }>(
  users: readonly T[],
  entries: ReadonlyArray<{ employeeId: string; data: unknown }>,
): T[] {
  const byEmployee = new Map<string, { data: unknown }[]>();
  for (const entry of entries) {
    const list = byEmployee.get(entry.employeeId) ?? [];
    list.push(entry);
    byEmployee.set(entry.employeeId, list);
  }
  return users.map((user) => {
    const label = attendancePositionLabel(byEmployee.get(user.id) ?? []);
    return label ? { ...user, positionTitle: label } : user;
  });
}

/** Текст уведомления: в режиме журналов по явкам — что будет с журналами. */
export function attendanceImportAlertText(input: { journals: boolean; at: string }) {
  const title = "Не загрузились явки iiko";
  const label = input.journals
    ? "Пока загрузка не пройдёт, гигиенический журнал и журнал здоровья не отмечают открывших смену. Проверьте подключение iiko."
    : "Явки сотрудников не попадают в табель. Проверьте подключение iiko.";
  const hint = `сбой в ${input.at}, следующая попытка — по расписанию`;
  return { title, label, hint };
}
