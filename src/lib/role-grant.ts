import { normalizeUserRole, type UserRole } from "@/lib/user-roles";

/**
 * Who may give someone the «manager» role: ROOT and manager-level people
 * (session role manager/owner — «Разрешение менять настройки», partners and
 * network membership resolve to "owner"). A head chef cannot lift anyone
 * above their own role.
 */
export function canGrantManagerRole(actor: {
  role?: string | null;
  isRoot?: boolean | null;
}): boolean {
  if (actor.isRoot === true) return true;
  if (!actor.role) return false;
  return normalizeUserRole(actor.role) === "manager";
}

/**
 * The role a person actually gets when `actor` picks `role` for them, used
 * where the role is derived (a «Руководство» position): a head chef's choice
 * of «manager» becomes «head_chef».
 */
export function clampGrantedRole(
  actor: { role?: string | null; isRoot?: boolean | null },
  role: UserRole
): UserRole {
  if (role === "manager" && !canGrantManagerRole(actor)) return "head_chef";
  return role;
}

/** Server answer when someone below manager tries to give manager rights. */
export const MANAGER_ROLE_GRANT_ERROR =
  "Роль «Руководитель» и разрешение менять настройки выдаёт только руководитель";
