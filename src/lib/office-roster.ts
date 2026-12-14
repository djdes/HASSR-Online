import { isOfficeBuilding, type BuildingKindRef } from "@/lib/building-scope";
import { isManagementRole } from "@/lib/user-roles";

/** Человек для блока «Руководство» страницы «Офис». */
export type OfficeRosterPerson = {
  role: string | null;
  buildingIds: readonly string[];
  jobPosition?: { categoryKey?: string | null } | null;
};

/**
 * «Руководство» на странице «Офис» (владелец, 2026-11-23: «отображаем
 * сотрудника, директора, руководителя — тех, кто меняет журналы и т. д.»):
 * люди, закреплённые за офисом, и руководство всей компании — роль или
 * должность руководства без закрепления за объектами. Руководитель объекта
 * (закреплён за объектами) — на странице своего объекта. `knownBuildingIds` —
 * здания организации: висящие id удалённых объектов не считаются.
 */
export function isOfficeLeader(
  person: OfficeRosterPerson,
  officeId: string | null,
  knownBuildingIds: readonly string[],
): boolean {
  if (officeId && person.buildingIds.includes(officeId)) return true;
  const management = isManagementRole(person.role) || person.jobPosition?.categoryKey === "management";
  if (!management) return false;
  return !person.buildingIds.some((id) => knownBuildingIds.includes(id));
}

type OfficeAssignment = {
  buildingIds: readonly string[];
  managedBuildingIds: readonly string[];
};

/** Display only. Resolve against the full organization, never the viewer's subset. */
export function officeCoverage<T extends BuildingKindRef>(buildings: readonly T[], person: OfficeAssignment) {
  if (!buildings.some((b) => isOfficeBuilding(b) && person.buildingIds.includes(b.id))) return null;
  const selected = buildings.filter((b) => !isOfficeBuilding(b) && person.managedBuildingIds.includes(b.id));
  // Like scopeBuildingIds, ignore removed points. An empty selection includes future points.
  return selected.length ? selected : "all" as const;
}

export function managesPointFromOffice(buildings: readonly BuildingKindRef[], person: OfficeAssignment, pointId: string) {
  if (!buildings.some((b) => b.id === pointId && !isOfficeBuilding(b))) return false;
  const coverage = officeCoverage(buildings, person);
  return coverage === "all" || Boolean(coverage?.some((point) => point.id === pointId));
}
