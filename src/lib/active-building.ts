import { cache } from "react";
import { cookies } from "next/headers";
import type { Session } from "next-auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import {
  ACTIVE_BUILDING_COOKIE,
  ACTIVE_BUILDING_COOKIE_MAX_AGE_SEC,
  allowedBuildingsForUser,
  decodeBuildingCookie,
  encodeBuildingCookie,
  poolBuildingsFromContext,
  resolveActiveBuilding,
  scopeBuildingIds,
  viewedPointId,
  type BuildingContext,
  type BuildingOption,
} from "@/lib/building-scope";
import { db } from "@/lib/db";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Точки (2026-09-05): активная точка текущего запроса.
 *
 * Один источник для layout'а (переключатель в шапке), страниц журналов и
 * API: все читают контекст отсюда, поэтому список в шапке и фильтр
 * документов не расходятся. `cache` из React дедуплицирует вызовы в
 * рамках одного серверного рендера.
 *
 * Правила — в `resolveActiveBuilding` (src/lib/building-scope.ts):
 * флаг организации выключен или точек < 2 → `activeBuildingId = null`;
 * непустой `User.buildingIds` ограничивает выбор; cookie на недоступную
 * точку → первая доступная.
 */
export const loadBuildingContext = cache(
  async (session: Session): Promise<BuildingContext> => {
    const organizationId = getActiveOrgId(session);
    const [organization, buildings, user, cookieStore] = await Promise.all([
      db.organization.findUnique({
        where: { id: organizationId },
        select: { perLocationJournals: true },
      }),
      listOrganizationBuildings(organizationId),
      db.user.findUnique({
        where: { id: session.user.id },
        select: { organizationId: true, buildingIds: true, managedBuildingIds: true, lastActiveBuildingId: true },
      }),
      cookies(),
    ]);
    // Ограничение «работает на точках» действует только в домашней
    // организации: партнёр в кабинете клиента и ROOT при импёрсонации
    // видят все точки той организации, в которую вошли.
    const homeOrg = Boolean(user && user.organizationId === organizationId);
    // Руководитель объектов из офиса видит только свои объекты (2026-12-13).
    const userBuildingIds = homeOrg && user ? scopeBuildingIds(buildings, user.buildingIds, user.managedBuildingIds) : [];
    // Cookie — быстрый выбор на этом устройстве; без неё берём точку,
    // запомненную в аккаунте (новый телефон открывает ту же точку).
    const cookieBuildingId = decodeBuildingCookie(
      cookieStore.get(ACTIVE_BUILDING_COOKIE)?.value,
      organizationId,
    );
    return resolveActiveBuilding({
      enabled: organization?.perLocationJournals === true,
      buildings,
      userBuildingIds,
      cookieBuildingId:
        cookieBuildingId ?? (homeOrg && user ? user.lastActiveBuildingId : null),
      fullAccess: hasFullWorkspaceAccess(session.user),
    });
  },
);

/**
 * Точки, доступные человеку (2026-10-18): пункты «Мои точки» в меню раздела
 * «Объекты» и проверка страницы точки. Все точки организации в том же
 * порядке, что у переключателя в шапке, с учётом `User.buildingIds` в
 * домашней организации (как `loadBuildingContext`) — независимо от режима
 * «журналы по точкам». Партнёр и ROOT при импёрсонации видят все точки.
 */
export const listPersonBuildings = cache(
  async (session: Session): Promise<BuildingOption[]> => {
    const organizationId = getActiveOrgId(session);
    const [buildings, user] = await Promise.all([
      listOrganizationBuildings(organizationId),
      db.user.findUnique({
        where: { id: session.user.id },
        select: { organizationId: true, buildingIds: true, managedBuildingIds: true },
      }),
    ]);
    const homeOrg = Boolean(user && user.organizationId === organizationId);
    return allowedBuildingsForUser(
      buildings,
      homeOrg && user ? scopeBuildingIds(buildings, user.buildingIds, user.managedBuildingIds) : [],
    );
  },
);

/** Id активной точки для фильтра документов; null — без фильтра. */
export async function getActiveBuildingId(session: Session): Promise<string | null> {
  return (await loadBuildingContext(session)).activeBuildingId;
}

/** Точки для задач дня — см. `poolBuildingsFromContext`. */
export async function getPoolBuildings(session: Session): Promise<Array<{ id: string | null; name: string | null }>> {
  return poolBuildingsFromContext(await loadBuildingContext(session));
}

/** Объект из шапки для справочников и QR; null — вся организация (`viewedPointId`). */
export async function getViewedPointId(session: Session): Promise<string | null> {
  return viewedPointId(await loadBuildingContext(session));
}

export async function listOrganizationBuildings(
  organizationId: string,
): Promise<BuildingOption[]> {
  return db.building.findMany({
    where: { organizationId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, address: true, kind: true, icon: true },
  });
}

// Кроны и обязательства импортируют цели точек без next/headers.
export { buildingTargets, documentBuildingTargets } from "@/lib/building-targets";

/** Записать выбор точки в cookie (route handlers). */
export async function setActiveBuildingCookie(
  organizationId: string,
  buildingId: string,
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_BUILDING_COOKIE, encodeBuildingCookie(organizationId, buildingId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ACTIVE_BUILDING_COOKIE_MAX_AGE_SEC,
  });
}
