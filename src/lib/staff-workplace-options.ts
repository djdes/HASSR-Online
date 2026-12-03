import { isOfficeBuilding, type BuildingOption } from "@/lib/building-scope";

/** Administrative office records remain valid legacy assignments, but are not object choices. */
export function staffWorkplaceOptions(buildings: readonly BuildingOption[], value: readonly string[]) {
  const objects = buildings.filter((building) => !isOfficeBuilding(building));
  const objectIds = new Set(objects.map((building) => building.id));
  const knownIds = new Set(buildings.map((building) => building.id));
  return {
    objects,
    selectedIds: [...new Set(value.filter((id) => objectIds.has(id)))],
    administrative: buildings.some((building) => isOfficeBuilding(building) && value.includes(building.id)),
    unavailable: value.some((id) => !knownIds.has(id)),
    all: value.length === 0,
  };
}

/** An explicit object choice replaces administrative/stale ids; opening a form never does. */
export function toggleStaffWorkplace(buildings: readonly BuildingOption[], value: readonly string[], id: string): string[] {
  const options = staffWorkplaceOptions(buildings, value);
  if (!options.objects.some((building) => building.id === id)) return [...value];
  return options.selectedIds.includes(id) ? options.selectedIds.filter((selected) => selected !== id) : [...options.selectedIds, id];
}

/** Preserve an unseen primary object for point-scoped editors; clear only a removed visible object. */
export function staffPrimaryAfterSelection(buildings: readonly BuildingOption[], value: readonly string[], primaryId: string | null) {
  const visible = buildings.some((building) => building.id === primaryId && !isOfficeBuilding(building));
  return visible && primaryId && !value.includes(primaryId) ? null : primaryId;
}
