/**
 * «Кто на смене» на объекте в конкретный день — для подписи в журналах и
 * пропуска дней, когда объект не работал (2026-12-13).
 *
 * ПОЧЕМУ: автозаполнение подписывало каждую запись ответственным документа,
 * даже если по табелю у него выходной или отпуск, и заполняло дни, когда
 * на точке никого не было. На проверке это первое, что ловят: «в этот день
 * человек не работал, а журнал подписан им».
 *
 * Источники по приоритету:
 *   1. `BuildingClosedDay` — объект закрыт: смены нет, день не заполняется.
 *   2. Табель (`StaffShift`): если за месяц у организации загружены смены,
 *      то с первого по последний заполненный в табеле день (явки за 13–15
 *      число не «закрывают» 1–12-е, 2026-12-15) на смене ровно те,
 *      у кого есть смена на этом объекте в этот день. Никого — объект в
 *      этот день не работал. Объект без единой смены в месяце табелем не
 *      покрыт — для него действует график. Дни после последнего дня табеля (табель
 *      загрузили на полмесяца) — по графику, иначе ночное автозаполнение
 *      остановилось бы до следующей загрузки.
 *   3. График (недельные выходные, отметки, отпуска, больничные): на смене
 *      сотрудники объекта, у которых день не выходной. Если график ничего
 *      не знает (никого нет), день считается «неизвестным» — поведение как
 *      раньше: подпись ответственного, день заполняется.
 */
import type { PrismaClient } from "@prisma/client";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { isReadOnlyMember } from "@/lib/permission-presets";
import { loadStaffScheduleMap, staffScheduleKey } from "@/lib/staff-journal-autofill";

export type ShiftDaySource = "closed" | "timesheet" | "schedule" | "unknown";

export type ShiftDay = {
  /** Кто на смене на объекте (id сотрудников). */
  userIds: string[];
  source: ShiftDaySource;
};

export type ShiftUser = {
  id: string;
  name: string;
  role?: string | null;
  positionTitle?: string | null;
  buildingIds?: string[] | null;
  /** Наблюдатель и контроль-группа день не подписывают. */
  permissionPreset?: string | null;
};

type ShiftDb = Pick<
  PrismaClient,
  "staffShift" | "buildingClosedDay" | "user" | "staffWorkOffDay" | "staffVacation" | "staffSickLeave"
>;

const MS_DAY = 86_400_000;

function utcDate(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

function toKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthKey(dateKey: string): string {
  return dateKey.slice(0, 7);
}

/** Объект закрыт или по табелю никого — день не заполняется. */
export function isShiftDayClosed(day: ShiftDay | undefined): boolean {
  if (!day) return false;
  return day.source === "closed" || (day.source === "timesheet" && day.userIds.length === 0);
}

/**
 * Старшинство должностей для подписи, когда ответственного нет на смене.
 * Совпадение — по началу названия должности без регистра.
 */
const SIGNER_RANK = [
  "директор",
  "управляющ",
  "шеф",
  "су-шеф",
  "заведующ",
  "менеджер",
  "администратор",
  "технолог",
  "старший",
  "повар-кассир",
  "повар",
  "бармен-кассир",
  "бармен",
  "кассир",
];

function signerRank(user: ShiftUser): number {
  const title = (user.positionTitle ?? "").toLowerCase().trim();
  const index = SIGNER_RANK.findIndex((prefix) => title.startsWith(prefix));
  if (index >= 0) return index;
  if (user.role === "manager" || user.role === "owner") return SIGNER_RANK.length;
  return SIGNER_RANK.length + 1;
}

/**
 * Кто подписывает запись дня: ответственный, если он на смене; иначе
 * старший по должности из тех, кто на смене; если смена неизвестна —
 * ответственный (прежнее поведение).
 */
export function pickShiftSigner(params: {
  day: ShiftDay | undefined;
  responsibleUserId: string | null;
  users: readonly ShiftUser[];
}): string | null {
  const { day, responsibleUserId } = params;
  if (!day || day.source === "unknown") return responsibleUserId;
  if (responsibleUserId && day.userIds.includes(responsibleUserId)) return responsibleUserId;
  const onShift = params.users.filter(
    (user) => day.userIds.includes(user.id) && !isReadOnlyMember(user)
  );
  if (onShift.length === 0) return day.source === "schedule" ? responsibleUserId : null;
  const sorted = [...onShift].sort(
    (a, b) => signerRank(a) - signerRank(b) || a.name.localeCompare(b.name, "ru")
  );
  return sorted[0].id;
}

/**
 * Смены объекта на даты. `buildingId = null` — документ без объекта: на
 * смене все, у кого есть смена/рабочий день в организации.
 */
export async function loadShiftDays(
  db: ShiftDb,
  params: { organizationId: string; buildingId: string | null; dateKeys: readonly string[] }
): Promise<Map<string, ShiftDay>> {
  const result = new Map<string, ShiftDay>();
  const dateKeys = [...new Set(params.dateKeys)].sort();
  if (dateKeys.length === 0) return result;
  const from = utcDate(dateKeys[0]);
  const to = utcDate(dateKeys[dateKeys.length - 1]);

  const closedRows = params.buildingId
    ? await db.buildingClosedDay.findMany({
        where: { buildingId: params.buildingId, date: { gte: from, lte: to } },
        select: { date: true },
      })
    : [];
  const closed = new Set(closedRows.map((row) => toKey(row.date)));

  // Месяцы, за которые у организации загружен табель.
  const monthStart = utcDate(`${monthKey(dateKeys[0])}-01`);
  const lastMonth = monthKey(dateKeys[dateKeys.length - 1]);
  const [ly, lm] = lastMonth.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(ly, lm, 0));
  const shifts = await db.staffShift.findMany({
    where: { organizationId: params.organizationId, date: { gte: monthStart, lte: monthEnd } },
    select: { userId: true, buildingId: true, date: true },
  });
  // Табель за месяц действует с первого по последний заполненный в нём день.
  const timesheetUntil = new Map<string, string>();
  const timesheetFrom = new Map<string, string>();
  for (const row of shifts) {
    const key = toKey(row.date);
    const month = monthKey(key);
    if ((timesheetUntil.get(month) ?? "") < key) timesheetUntil.set(month, key);
    const from = timesheetFrom.get(month);
    if (!from || key < from) timesheetFrom.set(month, key);
  }
  // Табель действует для объекта, только если у объекта в этом месяце есть
  // хоть одна смена: объект, которого в табеле нет вовсе (не сопоставили
  // подразделение, табель ведут не на все точки), остаётся на графике, а не
  // «закрыт» весь месяц.
  const buildingMonths = new Set(
    shifts
      .filter((row) => !params.buildingId || row.buildingId === params.buildingId)
      .map((row) => monthKey(toKey(row.date)))
  );
  const coveredByTimesheet = (key: string) => {
    if (!buildingMonths.has(monthKey(key))) return false;
    const until = timesheetUntil.get(monthKey(key));
    const from = timesheetFrom.get(monthKey(key));
    return Boolean(until && from && key >= from && key <= until);
  };
  const shiftByDay = new Map<string, Set<string>>();
  for (const row of shifts) {
    if (params.buildingId && row.buildingId !== params.buildingId) continue;
    const key = toKey(row.date);
    if (!shiftByDay.has(key)) shiftByDay.set(key, new Set());
    shiftByDay.get(key)!.add(row.userId);
  }

  const scheduleKeys = dateKeys.filter((key) => !closed.has(key) && !coveredByTimesheet(key));
  let staff: { id: string; buildingIds: string[] }[] = [];
  let schedule = new Map<string, string>();
  if (scheduleKeys.length > 0) {
    staff = await db.user.findMany({
      where: {
        AND: [
          { organizationId: params.organizationId, ...ORG_ROSTER_WHERE },
          params.buildingId
            ? { OR: [{ buildingIds: { isEmpty: true } }, { buildingIds: { has: params.buildingId } }] }
            : {},
        ],
      },
      select: { id: true, buildingIds: true },
    });
    schedule = await loadStaffScheduleMap(db, {
      employeeIds: staff.map((user) => user.id),
      dateKeys: scheduleKeys,
      organizationId: params.organizationId,
    });
  }

  for (const key of dateKeys) {
    if (closed.has(key)) {
      result.set(key, { userIds: [], source: "closed" });
      continue;
    }
    if (coveredByTimesheet(key)) {
      result.set(key, { userIds: [...(shiftByDay.get(key) ?? [])].sort(), source: "timesheet" });
      continue;
    }
    const working = staff
      .filter((user) => !schedule.has(staffScheduleKey(user.id, key)))
      .map((user) => user.id)
      .sort();
    result.set(key, working.length > 0 ? { userIds: working, source: "schedule" } : { userIds: [], source: "unknown" });
  }
  return result;
}

/** Даты между ключами включительно (для тестов и загрузки табеля). */
export function dateKeysBetween(fromKey: string, toKeyValue: string): string[] {
  const out: string[] = [];
  for (let t = utcDate(fromKey).getTime(); t <= utcDate(toKeyValue).getTime(); t += MS_DAY) {
    out.push(toKey(new Date(t)));
  }
  return out;
}
