import { canAdministerOrganization } from "@/lib/role-access";
import type { UserRole } from "@/lib/user-roles";

/** Кто выдаёт роль: роль, ROOT, «Роль» и (на сайте) партнёрский доступ. */
export type ManagerGrantActor = {
  role?: string | null;
  isRoot?: boolean | null;
  permissionPreset?: string | null;
  orgPresetOverrides?: Record<string, string[]> | null;
  partnerAccess?: { level?: string | null } | null;
};

/**
 * Who may give someone the «manager» role («Роль» «Администратор»): only an
 * «Администратор» (`canAdministerOrganization`, этап 3, 2026-12-19) — ROOT,
 * an edit-level partner, or «Роль» «Администратор» that is not read-only.
 * A role-only actor keeps the old answer (manager/owner → «Администратор»
 * by `defaultPresetFromRole`). A head chef — also a network member whose
 * session role is "owner" but whose home «Роль» is head chef — an observer
 * and a view-level partner cannot lift anyone to manager.
 */
export function canGrantManagerRole(actor: ManagerGrantActor): boolean {
  return canAdministerOrganization(actor);
}

/**
 * The role a person actually gets when `actor` picks `role` for them, used
 * where the role is derived (a «Руководство» position): a head chef's choice
 * of «manager» becomes «head_chef».
 */
export function clampGrantedRole(actor: ManagerGrantActor, role: UserRole): UserRole {
  if (role === "manager" && !canGrantManagerRole(actor)) return "head_chef";
  return role;
}

/** Server answer when someone below manager tries to give manager rights. */
export const MANAGER_ROLE_GRANT_ERROR =
  "Роль «Администратор» (руководитель) выдаёт только руководитель";
