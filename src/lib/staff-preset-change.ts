import {
  defaultPresetFromRole,
  effectivePreset,
  hasCapability,
  isValidPreset,
  type PermissionPreset,
} from "@/lib/permission-presets";
import { canAdministerOrganization } from "@/lib/role-access";
import { canGrantManagerRole, clampGrantedRole, MANAGER_ROLE_GRANT_ERROR } from "@/lib/role-grant";
import {
  MANAGEMENT_LOSS_ERRORS,
  managementLossRefusal,
  roleForPositionCategory,
} from "@/lib/staff-position-change";
import { isManagementRole, normalizeUserRole, toCanonicalUserRole, type UserRole } from "@/lib/user-roles";

/**
 * «Роль» сотрудника (`POST /api/staff/[id]/preset`) — единственная
 * настройка прав (решение владельца 2026-12-18: «набора прав нет, есть
 * Роль»). Роль в базе (`User.role`, её читают страницы, уведомления, боты
 * и ключи API) идёт следом за выбранной «Ролью» — `roleForPreset`:
 *
 *   • менять может только администратор (`canAdministerOrganization`:
 *     не наблюдатель, не контроль-группа, партнёр — только «с правкой»);
 *   • `null` — «по должности (автоматически)»: роль из рубрики должности;
 *   • себе нельзя поставить роль без «Администратора» — руководитель
 *     заперся бы снаружи настроек, а вернуть права было бы некому;
 *   • «Администратора» выдаёт только тот, кто может дать роль руководителя;
 *   • владельца аккаунта и себя из руководства не убрать.
 *
 * Чистая функция: маршрут подставляет пользователя сессии и цель из базы.
 */

export type PresetChangeActor = {
  id: string;
  role?: string | null;
  isRoot?: boolean | null;
  permissionPreset?: string | null;
  orgPresetOverrides?: Record<string, string[]> | null;
  partnerAccess?: { level?: string | null } | null;
};

export type PresetChangeTarget = {
  id: string;
  role: string | null;
  isRoot?: boolean | null;
  permissionPreset: string | null;
  /** Рубрика должности (`JobPosition.categoryKey`), null — без должности. */
  positionCategoryKey?: string | null;
  isAccountOwner?: boolean;
};

export type PresetChangeDecision =
  | {
      ok: true;
      preset: PermissionPreset | null;
      changed: boolean;
      effective: PermissionPreset;
      /** Роль в базе после смены (каноническая). */
      nextRole: string;
      roleChanged: boolean;
    }
  | { ok: false; status: 400 | 403; code: PresetChangeRefusal; error: string };

export type PresetChangeRefusal =
  | "NOT_ADMIN"
  | "INVALID_PRESET"
  | "ROOT_TARGET"
  | "SELF_LOCKOUT"
  | "MANAGER_GRANT"
  | "MANAGEMENT_LOSS"
  | "ACCOUNT_OWNER";

const STAFF_LEVEL_ROLES = new Set(["cook", "waiter"]);

export const ACCOUNT_OWNER_ROLE_ERROR = MANAGEMENT_LOSS_ERRORS.accountOwner;

/** Кто выдаёт роль: для «по должности» роль руководителя у шефа сжимается до шефа. */
type GrantActor = { role?: string | null; isRoot?: boolean | null };

/**
 * Роль, которую даёт «По должности» (без явной «Роли»). Должность из
 * руководства оставляет руководителя и заведующего собой; того, кто сейчас
 * не руководство (например, вернулся из контроль-группы — роль в базе тогда
 * «сотрудник»), она поднимает только до заведующего: «Администратора»
 * выдают явно, а не побочным действием (ревью 2026-12-18).
 */
export function autoRoleFor(input: {
  currentRole: string | null | undefined;
  positionCategoryKey: string | null | undefined;
  actor?: GrantActor | null;
}): string {
  const current = toCanonicalUserRole(input.currentRole);
  if (!input.positionCategoryKey) return current;
  let derived = roleForPositionCategory(input.currentRole, input.positionCategoryKey) as UserRole;
  if (derived === "manager" && !isManagementRole(current)) derived = "head_chef";
  return input.actor ? clampGrantedRole(input.actor, derived) : derived;
}

/** «Роль» по должности — подсказка «Сейчас: …» у варианта «По должности». */
export function autoPresetFor(input: {
  currentRole: string | null | undefined;
  positionCategoryKey: string | null | undefined;
  actor?: GrantActor | null;
}): PermissionPreset {
  return defaultPresetFromRole(autoRoleFor(input));
}

/**
 * Что окно «Роль» показывает сохранённым. Явная «Роль» — она. Без неё —
 * «По должности», если должность даёт ту же роль, что у человека сейчас;
 * иначе — действующая роль (старые данные, владелец аккаунта на рядовой
 * должности): выбор «По должности» её сменил бы, и окно предупредит об этом
 * (ревью 2026-12-18).
 */
export function savedPresetChoice(input: {
  role: string | null | undefined;
  isRoot?: boolean | null;
  permissionPreset: string | null | undefined;
  positionCategoryKey: string | null | undefined;
}): PermissionPreset | null {
  if (input.isRoot === true) return null;
  if (input.permissionPreset && isValidPreset(input.permissionPreset)) return input.permissionPreset;
  const current = effectivePreset({ role: input.role, permissionPreset: null });
  const auto = autoPresetFor({ currentRole: input.role, positionCategoryKey: input.positionCategoryKey });
  return current === auto ? null : current;
}

/** Роль в базе для выбранной «Роли» (`null` — по должности). */
export function roleForPreset(
  preset: PermissionPreset | null,
  input: {
    currentRole: string | null | undefined;
    positionCategoryKey: string | null | undefined;
    actor?: GrantActor | null;
  }
): string {
  switch (preset) {
    case null:
      return autoRoleFor(input);
    case "admin":
      return "manager";
    case "head_chef":
      return "head_chef";
    case "waiter":
      return "waiter";
    default: {
      // Сотрудник, продавец, кассир, уборщик, контроль-группа, наблюдатель:
      // не руководство. Повар и официант остаются собой, остальные — повар.
      const current = normalizeUserRole(input.currentRole);
      return STAFF_LEVEL_ROLES.has(current) ? current : "cook";
    }
  }
}

export function decidePresetChange(input: {
  actor: PresetChangeActor;
  target: PresetChangeTarget;
  preset: string | null;
}): PresetChangeDecision {
  const { actor, target } = input;
  if (!canAdministerOrganization(actor)) {
    return { ok: false, status: 403, code: "NOT_ADMIN", error: "Роль меняет администратор" };
  }
  if (input.preset !== null && !isValidPreset(input.preset)) {
    return { ok: false, status: 400, code: "INVALID_PRESET", error: "Такой роли нет" };
  }
  if (target.isRoot) {
    return { ok: false, status: 400, code: "ROOT_TARGET", error: "У администратора платформы роль не меняется" };
  }
  const preset = input.preset as PermissionPreset | null;
  const currentRole = toCanonicalUserRole(target.role);
  const nextRole = roleForPreset(preset, {
    currentRole: target.role,
    positionCategoryKey: target.positionCategoryKey ?? null,
    actor,
  });
  const isSelf = target.id === actor.id;
  if (isSelf) {
    const keepsAdmin = hasCapability(
      { permissionPreset: preset, role: nextRole, orgPresetOverrides: actor.orgPresetOverrides },
      "admin.full"
    );
    if (!keepsAdmin) {
      return {
        ok: false,
        status: 400,
        code: "SELF_LOCKOUT",
        error: "Нельзя снять с себя «Администратора»: вы потеряете доступ к настройкам. Попросите другого администратора",
      };
    }
  }
  // Владелец аккаунта ведёт тариф и настройки — он всегда «Администратор»
  // (как `accountOwnerRoleFix`); заведующий — тоже руководство, поэтому
  // `managementLossRefusal` этого не ловит (ревью 2026-12-18).
  if (target.isAccountOwner === true && nextRole !== "manager") {
    return { ok: false, status: 400, code: "ACCOUNT_OWNER", error: ACCOUNT_OWNER_ROLE_ERROR };
  }
  if (nextRole === "manager" && currentRole !== "manager" && !canGrantManagerRole(actor)) {
    return { ok: false, status: 403, code: "MANAGER_GRANT", error: MANAGER_ROLE_GRANT_ERROR };
  }
  const loss = managementLossRefusal({
    currentRole,
    nextRole,
    isSelf,
    isAccountOwner: target.isAccountOwner === true,
  });
  if (loss) {
    return { ok: false, status: 400, code: "MANAGEMENT_LOSS", error: MANAGEMENT_LOSS_ERRORS[loss] };
  }
  const current = target.permissionPreset && isValidPreset(target.permissionPreset) ? target.permissionPreset : null;
  return {
    ok: true,
    preset,
    changed: current !== preset,
    effective: effectivePreset({ permissionPreset: preset, role: nextRole }),
    nextRole,
    roleChanged: nextRole !== currentRole,
  };
}

/**
 * Выкинуть ли человека из сессии после смены «Роли». Роль в токене
 * читается только при входе, поэтому при смене роли другого человека ему
 * нужно войти заново. Себя не выкидываем — кроме держателя старой галки
 * «Разрешение менять настройки»: её токен перечитывает на каждом запросе,
 * и после снятия галки сессия без нового входа упала бы до сотрудника.
 */
export function shouldEndSessionAfterRoleChange(input: {
  roleChanged: boolean;
  targetId: string;
  actorId: string;
  settingsFlagDropped: boolean;
}): boolean {
  if (!input.roleChanged) return false;
  return input.targetId !== input.actorId || input.settingsFlagDropped;
}
