import { canAdministerOrganization } from "@/lib/role-access";
import {
  decideStaffTargetAction,
  staffTargetPermissions,
  type StaffTargetActor,
  type StaffTargetFacts,
  type StaffTargetPermissions,
} from "@/lib/staff-target-guard";

/**
 * Окно «Настройка доступа» сотрудника (`GET /api/users/[id]/access`, этап 3,
 * AC17): что смотрящему можно с человеком и что ему показать.
 *
 *   • `allowed` — то же правило, что у маршрутов (`staffTargetPermissions`):
 *     окно прячет вход и Telegram без `access`, «Доступ к QR» без `edit`;
 *   • «Роль» меняет только «Администратор» (`canAdministerOrganization`) и
 *     только тому, кого ему можно уволить (`deactivate`): не ROOT, не чужой
 *     владелец аккаунта, руководителя — только тот, кто выдаёт руководителя;
 *   • логин, почта входа и Telegram — только с `access` (P3-R21): наблюдатель,
 *     контроль-группа и партнёр «на просмотр» их не видят, другой
 *     администратор не видит логин владельца аккаунта.
 */
export type StaffAccessActor = StaffTargetActor & Parameters<typeof canAdministerOrganization>[0];

const NO_ACTIONS: StaffTargetPermissions = { edit: false, access: false, deactivate: false };

export function staffAccessPermissions(
  actor: StaffAccessActor,
  facts: StaffTargetFacts | null,
): { allowed: StaffTargetPermissions; canChangePreset: boolean } {
  if (!facts) return { allowed: NO_ACTIONS, canChangePreset: false };
  return {
    allowed: staffTargetPermissions(actor, facts),
    canChangePreset:
      canAdministerOrganization(actor) &&
      !facts.isRoot &&
      decideStaffTargetAction(actor, facts, "deactivate") === null,
  };
}

/** Данные входа человека: без права «вход» — null (окно их и не показывает). */
export function staffSignInFields(
  allowed: Pick<StaffTargetPermissions, "access">,
  user: { email: string | null; passwordHash: string | null; telegramChatId: string | null },
): {
  email: string | null;
  login: string | null;
  hasBrowserAccess: boolean | null;
  hasTelegramAccess: boolean | null;
} {
  if (!allowed.access) {
    return { email: null, login: null, hasBrowserAccess: null, hasTelegramAccess: null };
  }
  return {
    email: user.email,
    // Пароль наружу не отдаём — только факт, что вход в браузер вообще возможен.
    login: user.passwordHash ? user.email : null,
    hasBrowserAccess: Boolean(user.passwordHash),
    hasTelegramAccess: Boolean(user.telegramChatId),
  };
}
