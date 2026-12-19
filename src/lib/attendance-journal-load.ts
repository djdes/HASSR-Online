/**
 * Загрузка плана «Журналов по явкам iiko» из табеля (`StaffShift`), см.
 * `attendance-journal.ts`. Отдельно от чистого модуля: здесь запросы к БД.
 */
import type { PrismaClient } from "@prisma/client";
import {
  ATTENDANCE_COVERAGE_DAYS,
  buildAttendancePlan,
  type AttendancePlan,
} from "@/lib/attendance-journal";

type PlanDb = Pick<PrismaClient, "staffShift">;

const MS_DAY = 86_400_000;

function utcDate(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

function toKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function loadAttendancePlan(
  db: PlanDb,
  params: { organizationId: string; buildingId: string | null; dateKeys: readonly string[]; todayKey: string },
): Promise<AttendancePlan> {
  const dateKeys = [...new Set(params.dateKeys)].filter((key) => key <= params.todayKey).sort();
  if (dateKeys.length === 0) return new Map();
  const shifts = await db.staffShift.findMany({
    where: { organizationId: params.organizationId, date: { in: dateKeys.map(utcDate) } },
    select: { userId: true, buildingId: true, date: true, positions: true, startTime: true },
  });
  // Объект «ведётся по явкам», если за последние 35 дней у него была явка:
  // точка, подразделение которой в iiko не сопоставлено, остаётся на графике.
  const from = new Date(utcDate(dateKeys[0]).getTime() - ATTENDANCE_COVERAGE_DAYS * MS_DAY);
  const covered = await db.staffShift.findMany({
    where: {
      organizationId: params.organizationId,
      ...(params.buildingId ? { buildingId: params.buildingId } : {}),
      date: { gte: from, lte: utcDate(dateKeys[dateKeys.length - 1]) },
    },
    select: { date: true },
    distinct: ["date"],
  });
  const coveredKeys = covered.map((row) => toKey(row.date));
  return buildAttendancePlan({
    buildingId: params.buildingId,
    dateKeys,
    todayKey: params.todayKey,
    shifts: shifts.map((row) => ({
      userId: row.userId,
      buildingId: row.buildingId,
      dateKey: toKey(row.date),
      positions: row.positions ?? [],
      startTime: row.startTime ?? null,
    })),
    coveredBuilding: (dateKey) => {
      const since = toKey(new Date(utcDate(dateKey).getTime() - ATTENDANCE_COVERAGE_DAYS * MS_DAY));
      return coveredKeys.some((key) => key >= since && key <= dateKey);
    },
  });
}
