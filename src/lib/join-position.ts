import { canGrantManagerRole } from "@/lib/role-grant";
import { isManagementRole } from "@/lib/user-roles";

/**
 * Должность при саморегистрации по QR (ревью ролей 2026-12-17).
 *
 * Раньше форма по QR предлагала все должности организации, а должность из
 * «Руководства» давала роль «Руководитель»: любой, кто держал ссылку, сам
 * назначал себя руководителем. Теперь:
 *   • в списке — должности сотрудников и должность, которую выбрал тот, кто
 *     выписал ссылку (если она из «Руководства»);
 *   • должность «Руководства» принимается только та, что выбрана в ссылке;
 *   • роль «Руководитель» она даёт, только если выписавший сам может её
 *     выдавать (активен, не в архиве, руководитель или ROOT); иначе —
 *     «Главный повар», как при выборе в карточке (`clampGrantedRole`).
 */

export const MANAGEMENT_CATEGORY = "management";

type PositionLike = { id: string; categoryKey: string };

export type JoinLinkCreator = {
  role: string | null;
  isRoot: boolean;
  isActive: boolean;
  archivedAt: Date | null;
  canManageSettings: boolean;
};

export function joinablePositions<T extends PositionLike>(positions: readonly T[], suggestedId: string | null): T[] {
  return positions.filter((position) => position.categoryKey !== MANAGEMENT_CATEGORY || position.id === suggestedId);
}

export function joinPositionAllowed(position: PositionLike, suggestedId: string | null): boolean {
  return position.categoryKey !== MANAGEMENT_CATEGORY || position.id === suggestedId;
}

export function joinRoleFor(position: PositionLike, creator: JoinLinkCreator | null): "manager" | "head_chef" | "cook" {
  if (position.categoryKey !== MANAGEMENT_CATEGORY) return "cook";
  // «Разрешение менять настройки» поднимает до руководителя только
  // не-руководство — как в сессии: главный повар с галкой остаётся главным поваром.
  const effectiveRole = creator?.canManageSettings && !isManagementRole(creator.role) ? "owner" : (creator?.role ?? null);
  const creatorMayGrant =
    creator !== null &&
    creator.isActive &&
    creator.archivedAt === null &&
    canGrantManagerRole({ role: effectiveRole, isRoot: creator.isRoot });
  return creatorMayGrant ? "manager" : "head_chef";
}

export const JOIN_MANAGEMENT_POSITION_ERROR =
  "Должность руководства выбирает тот, кто выписал ссылку. Выберите свою должность из списка";
