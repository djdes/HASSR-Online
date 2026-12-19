import { isPointScoped, type PointScopeActor } from "@/lib/point-scope";
import { canAdministerOrganization, canManageWorkspace } from "@/lib/role-access";

/** Подключение и отключение аккаунта Smart Life — учётные данные организации. */
export const SMARTLIFE_ACCOUNT_ACTIONS = ["start", "confirm", "disconnect"] as const;

export function isSmartLifeAccountAction(action: string): boolean {
  return (SMARTLIFE_ACCOUNT_ACTIONS as readonly string[]).includes(action);
}

export type SmartLifeActor = Parameters<typeof canAdministerOrganization>[0] &
  Parameters<typeof canManageWorkspace>[0] &
  PointScopeActor;

/**
 * Кто работает с Smart Life (этап 3, AC16):
 *   • `connect` — подключить, подтвердить и отключить аккаунт: это учётные
 *     данные организации, их держит «Администратор»;
 *   • `manage` — смотреть подключения, привязывать датчики и розетки к
 *     оборудованию, управлять лампой: руководство, которое ведёт кабинет
 *     (шеф тоже), но не те, кто только смотрит.
 * Руководителю точки — ничего: аккаунт общий на всю компанию.
 * Одно правило для маршрута `/api/settings/smartlife` и кнопок на странице
 * «Оборудование».
 */
export function smartLifeAccess(actor: SmartLifeActor): { manage: boolean; connect: boolean } {
  if (isPointScoped(actor)) return { manage: false, connect: false };
  const manage = canManageWorkspace(actor);
  return { manage, connect: manage && canAdministerOrganization(actor) };
}
