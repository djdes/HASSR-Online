import { isReadOnlyViewer } from "@/lib/role-access";
import { canGrantManagerRole } from "@/lib/role-grant";
import { normalizeUserRole } from "@/lib/user-roles";

/**
 * Кто кого может менять в «Сотрудниках» (ревью ролей 2026-12-17).
 *
 * Раньше маршруты карточки сотрудника проверяли только «руководство ли
 * действующий», и главный повар сбрасывал пароль, отвязывал Telegram,
 * выпускал QR-вход и увольнял руководителя, а любой руководитель —
 * владельца аккаунта. Правило:
 *
 *   • наблюдатель, контроль-группа и партнёр «на просмотр» только смотрят
 *     — нельзя (в том числе смотреть ПИН, QR-вход и данные для входа);
 *   • ROOT, администратор платформы в кабинете («Войти») и партнёр с
 *     правкой в кабинете клиента — можно (их права выдала платформа);
 *   • ROOT-учётную запись — нельзя; себя — можно (свои ограничения у
 *     маршрута: «нельзя изменить свою роль» и т. п.);
 *   • владельца аккаунта — вход, Telegram, QR, ПИН, увольнение, архив,
 *     выключение и смена роли-пресета — только он сам;
 *   • руководителя (роль «Руководитель» или «Разрешение менять настройки»)
 *     — только тот, кто сам может выдать роль руководителя
 *     («Администратор», `canGrantManagerRole`).
 */

/** Что делают с сотрудником. */
export type StaffTargetActionKind =
  /** Карточка: имя, телефон, должность, точки. */
  | "edit"
  /** Вход: логин и пароль, Telegram, ссылка входа, личный QR, ПИН. */
  | "access"
  /** Увольнение, архив, удаление, выключение, смена роли-пресета. */
  | "deactivate";

export type StaffTargetActor = {
  id: string;
  role?: string | null;
  isRoot?: boolean | null;
  permissionPreset?: string | null;
  /** Администратор платформы или ROOT вошёл в кабинет («Войти»). */
  actingAsOrganizationId?: string | null;
  /** Партнёр в кабинете клиента: «на просмотр» только смотрит, с правкой — как платформа. */
  partnerAccess?: { level?: string | null } | null;
};

export type StaffTargetFacts = {
  id: string;
  role: string | null;
  isRoot: boolean;
  canManageSettings: boolean;
  isAccountOwner: boolean;
};

export type StaffTargetRefusal = "read_only" | "root" | "account_owner" | "manager";

export const STAFF_TARGET_ERRORS: Record<StaffTargetRefusal, string> = {
  read_only: "Вы только смотрите — менять сотрудников и смотреть их данные для входа нельзя",
  root: "ROOT-учётную запись менять нельзя",
  account_owner: "Вход, увольнение и роль владельца аккаунта меняет только он сам",
  manager: "Руководителя меняет только руководитель",
};

/** Цель — руководитель: роль «Руководитель» (и прежняя «owner») или галка настроек. */
export function isManagerLevelTarget(target: Pick<StaffTargetFacts, "role" | "canManageSettings">): boolean {
  return target.canManageSettings === true || (target.role ? normalizeUserRole(target.role) === "manager" : false);
}

export function decideStaffTargetAction(
  actor: StaffTargetActor,
  target: StaffTargetFacts,
  kind: StaffTargetActionKind
): StaffTargetRefusal | null {
  // Только смотрит — раньше любого «можно»: партнёр «на просмотр» больше не
  // считается платформой (этап 3, AC17).
  if (isReadOnlyViewer(actor)) return "read_only";
  const elevated =
    actor.isRoot === true ||
    (typeof actor.actingAsOrganizationId === "string" && actor.actingAsOrganizationId.length > 0) ||
    actor.partnerAccess?.level === "edit";
  if (elevated) return null;
  if (target.isRoot) return "root";
  if (target.id === actor.id) return null;
  if (target.isAccountOwner && kind !== "edit") return "account_owner";
  if (isManagerLevelTarget(target) && !canGrantManagerRole(actor)) return "manager";
  return null;
}

/** Какие кнопки сотрудника показать: то же правило, что у маршрутов. */
export type StaffTargetPermissions = { edit: boolean; access: boolean; deactivate: boolean };
export type StaffAllowed = StaffTargetPermissions;

/**
 * Кнопки сотрудника в «Сотрудниках» (этап 3, AC17): каждая — по
 * `decideStaffTargetAction`, как маршрут, который она вызывает. Себя
 * уволить, архивировать или удалить нельзя (маршруты отвечают 400) —
 * `deactivate` для себя всегда false.
 */
export function staffTargetPermissions(actor: StaffTargetActor, target: StaffTargetFacts): StaffTargetPermissions {
  const allowed = (kind: StaffTargetActionKind) => decideStaffTargetAction(actor, target, kind) === null;
  return {
    edit: allowed("edit"),
    access: allowed("access"),
    deactivate: target.id !== actor.id && allowed("deactivate"),
  };
}
