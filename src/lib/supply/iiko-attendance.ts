import { parseAttendanceGrid, type ParsedTimesheet } from "@/lib/timesheet-import";

import type { IikoAttendance, IikoCorporateItem, IikoEmployee, IikoRole } from "./iiko";

/**
 * Явки iiko → месяцы табеля (2026-12-15): тот же разбор, что у выгрузки
 * «Явки» в Excel (`parseAttendanceGrid`), — строки собираются в такую же
 * таблицу «Дата / Сотрудник / Должность / Подразделение / Приход / Уход».
 * Покрытые дни — весь запрошенный период: если человека нет в явках за
 * 14-е, он в этот день не работал, и прежняя смена за 14-е заменится.
 */
const HEADER = ["Дата", "Сотрудник", "Должность", "Подразделение", "Приход", "Уход", "Тип явки"];

/** «2026-12-13T07:40:00+03:00» → «2026-12-13 07:40» (время сервера iiko, без пересчёта поясов). */
function localStamp(value: string | null): string | null {
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
  return match ? `${match[1]} ${match[2] ?? "00:00"}` : null;
}

export function iikoAttendanceToTimesheet(input: {
  attendances: readonly IikoAttendance[];
  employees: readonly IikoEmployee[];
  roles: readonly IikoRole[];
  departments: readonly IikoCorporateItem[];
  /** Запрошенный период, YYYY-MM-DD. */
  from: string;
  to: string;
}): ParsedTimesheet {
  const employeeName = new Map(input.employees.map((employee) => [employee.id, employee.name]));
  const roleName = new Map(input.roles.map((role) => [role.id, role.name]));
  const departmentName = new Map(input.departments.map((department) => [department.id, department.name]));
  const grid: unknown[][] = [HEADER];
  for (const attendance of input.attendances) {
    const name = employeeName.get(attendance.employeeId);
    const start = localStamp(attendance.dateFrom);
    if (!name || !start) continue;
    // iiko can return older open shifts overlapping the requested interval.
    const day = start.slice(0, 10);
    if (day < input.from || day > input.to) continue;
    grid.push([
      day,
      name,
      (attendance.roleId && roleName.get(attendance.roleId)) ?? "",
      attendance.departmentName ?? (attendance.departmentId && departmentName.get(attendance.departmentId)) ?? "",
      start,
      localStamp(attendance.dateTo) ?? "",
      attendance.type ?? "",
    ]);
  }
  const parsed = parseAttendanceGrid("iiko", grid) ?? { months: [], warnings: [] };
  // Дни без явок в запрошенном периоде — тоже покрыты (никто не работал).
  for (const month of parsed.months) {
    const key = `${month.year}-${String(month.month).padStart(2, "0")}`;
    if (input.from.slice(0, 7) === key) month.fromDay = Number(input.from.slice(8, 10));
    else month.fromDay = 1;
    if (input.to.slice(0, 7) === key) month.toDay = Number(input.to.slice(8, 10));
    else month.toDay = null;
  }
  return parsed;
}
