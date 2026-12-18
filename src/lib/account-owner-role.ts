import { hasNormalizedUserRole } from "@/lib/user-roles";

/**
 * Владелец аккаунта ведёт тариф и настройки, поэтому он «Администратор»
 * (2026-12-18: права решает «Роль»): роль в базе — руководитель, а явная
 * «Роль» не «Администратор» снимается — дальше роль «по должности»,
 * то есть «Администратор» от роли руководителя. Возвращает, что поменять
 * (null — всё уже так).
 */
export function accountOwnerRoleFix(user: {
  role: string | null;
  permissionPreset: string | null;
}): { role?: "manager"; permissionPreset?: null } | null {
  const fix: { role?: "manager"; permissionPreset?: null } = {};
  if (!hasNormalizedUserRole(user.role, "manager")) fix.role = "manager";
  if (user.permissionPreset !== null && user.permissionPreset !== "admin") fix.permissionPreset = null;
  return Object.keys(fix).length > 0 ? fix : null;
}
