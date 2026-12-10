import type { Session } from "next-auth";
import type { EquipmentCardData } from "@/components/settings/equipment-dialog";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { loadBuildingContext, listOrganizationBuildings } from "@/lib/active-building";
import { buildPlaceOptions } from "@/lib/area-building";
import { objectsFirst } from "@/lib/building-scope";
import { hasTemperatureSensor } from "@/lib/equipment-sensor";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { objectInScope, objectScopeIds, objectSelectable, staffInObjectScope } from "@/lib/point-objects";
import { getUserDisplayTitle, isManagementRole } from "@/lib/user-roles";

/**
 * Карточка единицы для окна вне страницы «Оборудование» (журнал
 * холодильников, 2026-12-10): места, люди и дубли считаются по тем же
 * правилам, что на `/settings/equipment` — область точек человека.
 *
 * @returns null, если единицы нет в организации.
 */
export async function loadEquipmentEditor(
  session: Session,
  equipmentId: string,
): Promise<EquipmentCardData | null> {
  const orgId = getActiveOrgId(session);
  const item = await db.equipment.findFirst({
    where: { id: equipmentId, area: { organizationId: orgId } },
    include: {
      area: { select: { id: true, buildingId: true } },
      sensorMappings: { where: { readingType: "temperature" }, select: { readingType: true }, take: 1 },
      smartLifeBinding: { select: { id: true } },
    },
  });
  if (!item) return null;

  const [equipment, areas, staff, buildings, rooms, buildingContext] = await Promise.all([
    db.equipment.findMany({
      where: { area: { organizationId: orgId } },
      select: { id: true, name: true, area: { select: { buildingId: true } } },
    }),
    db.area.findMany({
      where: { organizationId: orgId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, buildingId: true },
    }),
    db.user.findMany({
      where: { organizationId: orgId, ...ORG_ROSTER_WHERE },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, positionTitle: true, canManageSettings: true, buildingIds: true, jobPosition: { select: { name: true } } },
    }),
    listOrganizationBuildings(orgId),
    db.room.findMany({
      where: { building: { organizationId: orgId } },
      select: { id: true, name: true, buildingId: true },
    }),
    loadBuildingContext(session),
  ]);

  const pointsOn = buildingContext.enabled;
  const orgBuildingIds = buildings.map((building) => building.id);
  const scopeIds = objectScopeIds({
    enabled: pointsOn,
    personBuildingIds: buildingContext.buildings.map((building) => building.id),
    actor: session.user,
  });
  const dialogBuildings = objectsFirst(buildings).filter((building) => objectInScope(scopeIds, orgBuildingIds, building.id));
  const dialogAreas = areas.filter((area) => objectSelectable(session.user, scopeIds, orgBuildingIds, area.buildingId));
  const dialogRooms = rooms.filter((room) => objectSelectable(session.user, scopeIds, orgBuildingIds, room.buildingId));

  return {
    areas: dialogAreas.map((area) => ({ id: area.id, name: area.name })),
    buildings: dialogBuildings.map((building) => ({ id: building.id, name: building.name })),
    places: buildPlaceOptions({ buildings: dialogBuildings, areas: dialogAreas, rooms: dialogRooms }),
    existingEquipment: equipment
      .filter((unit) => objectInScope(scopeIds, orgBuildingIds, unit.area.buildingId))
      .map((unit) => ({ id: unit.id, name: unit.name, buildingId: pointsOn ? unit.area.buildingId : null })),
    fillerOptions: staff
      .filter((user) => staffInObjectScope(scopeIds, orgBuildingIds, user.buildingIds))
      .map((user) => ({
        id: user.id,
        name: user.name,
        position: getUserDisplayTitle(user) || null,
        management: isManagementRole(user.role) || user.canManageSettings,
        buildingIds: user.buildingIds,
      })),
    orgBuildingIds: pointsOn && buildings.length >= 2 ? orgBuildingIds : [],
    equipmentBuildingId: item.area.buildingId,
    equipment: {
      id: item.id,
      name: item.name,
      type: item.type,
      areaId: item.area.id,
      serialNumber: item.serialNumber,
      tempMin: item.tempMin,
      tempMax: item.tempMax,
      tuyaDeviceId: item.tuyaDeviceId ?? null,
      fillerUserIds: item.fillerUserIds,
      sensorConnected: hasTemperatureSensor(item),
      lampModel: item.lampModel,
      lampLifetimeHours: item.lampLifetimeHours,
      lampInstalledAt: item.lampInstalledAt ? item.lampInstalledAt.toISOString().slice(0, 10) : null,
      lampUsedHours: item.lampUsedHours,
    },
  };
}
