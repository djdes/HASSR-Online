import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * «Пришла проверка» на общем планшете (2026-12-14): кто может открыть
 * журналы проверяющему. Руководитель (полный доступ) и сотрудник с галкой
 * «Может менять настройки» — обычно заведующая. Повар не может: доступ
 * проверяющего — решение руководства.
 */
export function canOpenInspectionFromKiosk(user: { role?: string | null; isRoot?: boolean | null; canManageSettings?: boolean | null }): boolean {
  return hasFullWorkspaceAccess(user) || user.canManageSettings === true;
}

/** Ссылка проверяющему с планшета живёт сутки: на одну проверку. */
export const KIOSK_INSPECTION_TTL = "1d" as const;

export const INSPECTION_NOT_ALLOWED = "Открыть журналы проверяющему может руководитель или сотрудник с правом менять настройки";
