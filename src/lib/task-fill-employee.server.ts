import { NextResponse } from "next/server";

import type { db as Db } from "@/lib/db";
import {
  TASK_FILL_EMPLOYEE_SELECT,
  TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE,
  TASK_FILL_EMPLOYEE_UNAVAILABLE_ERROR,
  taskFillEmployeeRefusal,
  taskFillRowEmployeeId,
} from "@/lib/task-fill-employee";

/**
 * Проверка сотрудника строки для записывающих ручек `/api/task-fill/*` — как
 * `orgLockedResponse`: null — можно продолжать, иначе готовый ответ 403.
 * Ключ строки без сотрудника (сводка проверяющего, ключи адаптеров) не
 * проверяем. `client` — `db` самой ручки (в тестах ручек он подменён).
 */
export async function taskFillRowEmployeeRefusedResponse(
  link: { organizationId: string; rowKey: string },
  client: Pick<typeof Db, "user">
): Promise<NextResponse | null> {
  const employeeId = taskFillRowEmployeeId(link.rowKey);
  if (!employeeId) return null;
  const employee = await client.user.findUnique({ where: { id: employeeId }, select: TASK_FILL_EMPLOYEE_SELECT });
  if (!taskFillEmployeeRefusal(employee, link.organizationId)) return null;
  return NextResponse.json(
    { errorCode: TASK_FILL_EMPLOYEE_UNAVAILABLE_CODE, error: TASK_FILL_EMPLOYEE_UNAVAILABLE_ERROR },
    { status: 403 }
  );
}
