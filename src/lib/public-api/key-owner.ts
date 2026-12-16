import { isControlGroupMember, isObserverMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Владелец ключа — руководство, но не контроль-группа (она проверяет, а не
 * ведёт) и не наблюдатель: ему открыты инструменты руководителя и все ключи организации.
 * Остальные — линейные сотрудники: ключ работает с их правами.
 */
export function keyOwnerCanManage(owner: { role: string | null | undefined; permissionPreset?: string | null }): boolean {
  return (
    hasFullWorkspaceAccess({ role: owner.role, isRoot: false }) &&
    !isControlGroupMember({ permissionPreset: owner.permissionPreset ?? null, isRoot: false }) &&
    // «Наблюдатель» ничего не меняет — и по ключу тоже (ревью 2026-12-16).
    !isObserverMember({ permissionPreset: owner.permissionPreset ?? null, isRoot: false })
  );
}
