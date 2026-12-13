import { db } from "@/lib/db";
import {
  isOfficeBuilding,
  receivesPlaceEvent,
  scopeBuildingIds,
  splitsOfficeAndPoints,
  type BuildingKindRef,
} from "@/lib/building-scope";
import { placeBuildingOfUser } from "@/lib/point-assignments";

/**
 * Уведомления по месту (фаза 3 «Офис и точки», 2026-10-27): из получателей
 * события оставляем тех, кому оно по месту, — `receivesPlaceEvent`.
 * Событие точки (`buildingId`) — людям этой точки и офису, общее — офису;
 * в организации без офиса — как раньше.
 */
export async function filterRecipientsByPlace<
  T extends { buildingIds: string[]; id?: string; managedBuildingIds?: string[] },
>(
  organizationId: string,
  users: T[],
  buildingId?: string | null,
  /** Только люди самой точки — офис получает сводку отдельно. */
  onlyPlace = false,
): Promise<T[]> {
  if (users.length === 0) return users;
  const place = await loadPlaceContext(organizationId);
  if (!place) return users;
  const managed = await loadManagedBuildingIds(place, users);
  return users.filter((user) =>
    receivesPlaceEvent({
      ...place,
      userBuildingIds: scopeBuildingIds(
        place.buildings,
        user.buildingIds,
        user.managedBuildingIds ?? (user.id ? managed.get(user.id) : undefined),
      ),
      buildingId,
      onlyPlace,
    }),
  );
}

/**
 * «Руководит объектами» людей офиса (2026-12-13), которых вызывающий выбрал без
 * этого поля: одним запросом, только для сотрудников офиса.
 */
async function loadManagedBuildingIds(
  place: PlaceContext,
  users: ReadonlyArray<{ buildingIds: string[]; id?: string; managedBuildingIds?: string[] }>,
): Promise<Map<string, string[]>> {
  const officeIds = place.buildings.filter(isOfficeBuilding).map((building) => building.id);
  if (officeIds.length === 0) return new Map();
  const ids = users
    .filter((user) => user.id && !user.managedBuildingIds && user.buildingIds.some((id) => officeIds.includes(id)))
    .map((user) => user.id as string);
  if (ids.length === 0) return new Map();
  const rows = await db.user.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, managedBuildingIds: true },
  });
  return new Map(rows.map((row) => [row.id, row.managedBuildingIds]));
}

export type PlaceContext = { enabled: boolean; buildings: BuildingKindRef[]; split: boolean };

/** Точки организации для правил «кому по месту»; null — организации нет. */
export async function loadPlaceContext(organizationId: string): Promise<PlaceContext | null> {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { perLocationJournals: true, buildings: { select: { id: true, kind: true } } },
  });
  if (!org) return null;
  const context = { enabled: org.perLocationJournals, buildings: org.buildings };
  return { ...context, split: splitsOfficeAndPoints(context) };
}

/**
 * Точка события: оборудование (стоит в помещении на точке), помещение,
 * документ журнала или сотрудник (одна точка или отмеченная основной, если
 * точек несколько), — что известно, в этом порядке. Нет привязки — null
 * (общее событие).
 */
export async function placeOfEvent(
  organizationId: string,
  ref: { areaId?: string | null; equipmentId?: string | null; documentId?: string | null; userId?: string | null },
): Promise<string | null> {
  if (ref.equipmentId) {
    const equipment = await db.equipment.findFirst({
      where: { id: ref.equipmentId, area: { organizationId } },
      select: { area: { select: { buildingId: true } } },
    });
    if (equipment?.area.buildingId) return equipment.area.buildingId;
  }
  if (ref.areaId) {
    const area = await db.area.findFirst({
      where: { id: ref.areaId, organizationId },
      select: { buildingId: true },
    });
    if (area?.buildingId) return area.buildingId;
  }
  if (ref.documentId) {
    const document = await db.journalDocument.findFirst({
      where: { id: ref.documentId, organizationId },
      select: { buildingId: true },
    });
    if (document?.buildingId) return document.buildingId;
  }
  if (ref.userId) {
    const user = await db.user.findFirst({
      where: { id: ref.userId, organizationId },
      select: { buildingIds: true, primaryBuildingId: true },
    });
    const place = user ? placeBuildingOfUser(user) : null;
    if (place) return place;
  }
  return null;
}
