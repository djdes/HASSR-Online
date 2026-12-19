import { isReadOnlyMember } from "@/lib/permission-presets";
import { extractEmployeeId } from "@/lib/tasksflow-adapters/row-key";

/**
 * Сотрудник строки задачи TasksFlow (`/task-fill/<id>`, спецификация
 * 2026-12-18, AC14): ссылка подписана ключом интеграции, сессии нет, и
 * запись уходит от имени сотрудника из `rowKey`. Пишем только за живого
 * сотрудника этой организации: активного, не в архиве, не ROOT и не «только
 * смотрит» (наблюдатель, контроль-группа). Ссылка, выданная до архива или
 * смены «Роли», перестаёт работать.
 */

export type TaskFillEmployeeRow = {
  organizationId: string;
  isActive: boolean;
  archivedAt: Date | null;
  isRoot: boolean;
  permissionPreset: string | null;
} | null | undefined;

export const TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE = "employeeUnavailable" as const;
export const TASK_FILL_EMPLOYEE_UNAVAILABLE_ERROR =
  "Сотрудник этой задачи отключён, в архиве или работает только в режиме просмотра — заполнить задачу нельзя.";

/** null — можно писать; иначе код текста ошибки (`taskFill.errors.*`). */
export function taskFillEmployeeRefusal(
  employee: TaskFillEmployeeRow,
  organizationId: string
): typeof TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE | null {
  if (!employee) return TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE;
  if (employee.organizationId !== organizationId) return TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE;
  if (!employee.isActive || employee.archivedAt) return TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE;
  if (employee.isRoot) return TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE;
  if (isReadOnlyMember(employee)) return TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE;
  return null;
}

/** Поля сотрудника, которые нужны `taskFillEmployeeRefusal`. */
export const TASK_FILL_EMPLOYEE_SELECT = {
  organizationId: true,
  isActive: true,
  archivedAt: true,
  isRoot: true,
  permissionPreset: true,
} as const;

/**
 * Сотрудник, от имени которого пишет задача: `employee-…` / `freetask:…`
 * (`extractEmployeeId`) и уборщик помещения в режиме «по помещениям»
 * (`room::<помещение>::cleaner::<сотрудник>`). Проверяющий (`control::…`) —
 * не здесь: проверять может и контроль-группа.
 */
export function taskFillRowEmployeeId(rowKey: string): string | null {
  const employeeId = extractEmployeeId(rowKey);
  if (employeeId) return employeeId;
  const room = /^room::[^:]+::cleaner::([^:]+)$/.exec(rowKey);
  return room ? room[1] : null;
}
