import { isManagementRole, toCanonicalUserRole } from "@/lib/user-roles";

/**
 * Смена должности сотрудника (2026-12-01, владелец: «как изменить
 * единственного руководителя?»). Роль следует за рубрикой должности так же,
 * как при добавлении сотрудника (`deriveRoleFromCategory` в staff-create.ts):
 * должность «Руководства» — руководитель, другой рубрики — сотрудник. Чистые
 * правила без Prisma — их читают `PUT /api/users/[id]` и тесты.
 */

/** Роль после перевода на должность рубрики `categoryKey`. */
export function roleForPositionCategory(currentRole: string | null | undefined, categoryKey: string): string {
  const management = isManagementRole(currentRole);
  if (categoryKey === "management") return management ? toCanonicalUserRole(currentRole) : "manager";
  return management ? "cook" : toCanonicalUserRole(currentRole);
}

export type ManagementLossRefusal = "self" | "accountOwner";

/** Ответ сервера на отказ — по нему окно правки находит свой перевод. */
export const MANAGEMENT_LOSS_ERRORS: Record<ManagementLossRefusal, string> = {
  self: "Нельзя убрать себя из руководства",
  accountOwner: "Владелец аккаунта — всегда «Администратор»",
};

/**
 * Кого нельзя убрать из руководства (null — можно): себя — иначе человек сам
 * закрывает себе кабинет; владельца аккаунта — никому, иначе компания
 * остаётся без того, кто ведёт тариф и настройки. Владелец к тому же всегда
 * руководитель («Администратор», 2026-12-18): и в заведующие его не перевести.
 */
export function managementLossRefusal(input: {
  currentRole: string | null | undefined;
  nextRole: string | null | undefined;
  isSelf: boolean;
  isAccountOwner: boolean;
}): ManagementLossRefusal | null {
  const current = toCanonicalUserRole(input.currentRole);
  const next = toCanonicalUserRole(input.nextRole);
  if (current === next) return null;
  if (input.isSelf && isManagementRole(current) && !isManagementRole(next)) return "self";
  if (input.isAccountOwner && next !== "manager") return "accountOwner";
  return null;
}
