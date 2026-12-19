import { isReadOnlyMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * «Пришла проверка» на общем планшете (2026-12-14): кто может открыть
 * журналы проверяющему. Руководитель (полный доступ) и сотрудник с галкой
 * «Может менять настройки» — обычно заведующая. Повар не может: доступ
 * проверяющего — решение руководства. «Роль» «только смотрит» (наблюдатель,
 * контроль-группа) — никогда, даже с руководящей ролью в базе (AC14).
 */
export function canOpenInspectionFromKiosk(user: {
  role?: string | null;
  isRoot?: boolean | null;
  canManageSettings?: boolean | null;
  permissionPreset?: string | null;
}): boolean {
  return (hasFullWorkspaceAccess(user) || user.canManageSettings === true) && !isReadOnlyMember(user);
}

/** Ссылка проверяющему с планшета живёт сутки: на одну проверку. */
export const KIOSK_INSPECTION_TTL = "1d" as const;

/** Подпись ссылки, выданной планшетом (видна в «Настройки → Проверяющие»). */
export function kioskInspectionLabel(deviceLabel: string): string {
  return `${KIOSK_INSPECTION_LABEL_PREFIX} «${deviceLabel}»`;
}
export const KIOSK_INSPECTION_LABEL_PREFIX = "Проверка с планшета";

export const INSPECTION_NOT_ALLOWED = "Открыть журналы проверяющему может руководитель или сотрудник с правом менять настройки";

/**
 * «Отвязать планшет» на самом планшете (владелец, 2026-12-15: «как отвязать,
 * чтобы привязать к другому объекту? где кнопка выйти»): те же люди, что
 * открывают журналы проверяющему, — повар случайно планшет не отвяжет.
 */
export const canUnlinkKioskFromTablet = canOpenInspectionFromKiosk;
export const UNLINK_NOT_ALLOWED = "Отвязать планшет может руководитель или сотрудник с правом менять настройки";
