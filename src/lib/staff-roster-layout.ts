import { isManagementRole } from "@/lib/user-roles";

/**
 * Раскладка списка сотрудников по должностям (2026-12-01, владелец: «в
 * списке всех нету руководителей»). Список рисовал людей только внутри
 * должностей, и человек без должности — прежде всего владелец, заведённый
 * регистрацией, — не был виден нигде. Теперь он в рубрике своей роли, в
 * группе «Без должности».
 */

export type StaffColumn = "management" | "staff";

/** Рубрика человека без должности: роль руководства — «Руководство», остальные — «Сотрудники». */
export function unpositionedColumn(role: string | null | undefined): StaffColumn {
  return isManagementRole(role) ? "management" : "staff";
}

/**
 * Люди по должностям (по алфавиту) и без должности — по рубрикам. Должность,
 * которой нет в справочнике, считается отсутствующей: человек не теряется.
 */
export function groupStaffByPosition<E extends { name: string; role: string | null; jobPositionId: string | null }>(
  employees: readonly E[],
  positions: ReadonlyArray<{ id: string }>,
): { byPosition: Map<string, E[]>; unpositioned: Record<StaffColumn, E[]> } {
  const known = new Set(positions.map((position) => position.id));
  const byPosition = new Map<string, E[]>();
  const unpositioned: Record<StaffColumn, E[]> = { management: [], staff: [] };
  const sorted = [...employees].sort((a, b) => a.name.localeCompare(b.name, "ru"));
  for (const employee of sorted) {
    const positionId = employee.jobPositionId;
    if (positionId && known.has(positionId)) {
      const list = byPosition.get(positionId) ?? [];
      list.push(employee);
      byPosition.set(positionId, list);
    } else {
      unpositioned[unpositionedColumn(employee.role)].push(employee);
    }
  }
  return { byPosition, unpositioned };
}
