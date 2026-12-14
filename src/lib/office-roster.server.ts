import { isOfficeBuilding, type BuildingKindRef } from "@/lib/building-scope";
import { db } from "@/lib/db";
import { ORG_SIGNER_WHERE } from "@/lib/journal-roster";
import { managesPointFromOffice } from "@/lib/office-roster";

/** Only names for a point the viewer can already open. Never grant staff editing rights. */
export async function officeManagerNames(organizationId: string, buildings: readonly BuildingKindRef[], pointId: string) {
  const officeIds = buildings.filter(isOfficeBuilding).map((b) => b.id);
  if (!officeIds.length) return [];
  const office = await db.user.findMany({
    where: { organizationId, ...ORG_SIGNER_WHERE, buildingIds: { hasSome: officeIds } },
    orderBy: { name: "asc" },
    select: { name: true, buildingIds: true, managedBuildingIds: true },
  });
  return office.filter((person) => managesPointFromOffice(buildings, person, pointId)).map((person) => person.name);
}
