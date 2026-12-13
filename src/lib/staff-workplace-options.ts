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

/** «Где работает» сотрудника офиса (2026-12-13): места и объекты руководства. */
export type StaffWorkplace = { buildingIds: string[]; managedBuildingIds: string[] };

/** Офис организации, если есть объекты — без объектов офис в окне не нужен. */
export function staffOffice(buildings: readonly BuildingOption[]): BuildingOption | null {
  if (!buildings.some((building) => !isOfficeBuilding(building))) return null;
  return buildings.find((building) => isOfficeBuilding(building)) ?? null;
}

/**
 * Плашка «Офис» (2026-12-13, «в офисе все руководители объектов»): включили —
 * отмеченные объекты становятся объектами руководства, сотрудник работает в
 * офисе; сняли — объекты руководства снова те, где он работает. Так
 * руководитель кафе переводится в офис одним нажатием, не теряя своих объектов.
 */
export function toggleStaffOffice(
  buildings: readonly BuildingOption[],
  current: StaffWorkplace,
): StaffWorkplace {
  const office = staffOffice(buildings);
  if (!office) return { buildingIds: [...current.buildingIds], managedBuildingIds: [...current.managedBuildingIds] };
  const objectIds = new Set(buildings.filter((building) => !isOfficeBuilding(building)).map((building) => building.id));
  const objectsOf = (ids: readonly string[]) => [...new Set(ids.filter((id) => objectIds.has(id)))];
  if (current.buildingIds.includes(office.id)) {
    return { buildingIds: objectsOf(current.managedBuildingIds), managedBuildingIds: [] };
  }
  return { buildingIds: [office.id], managedBuildingIds: objectsOf(current.buildingIds) };
}

/** Отметка объекта руководства у сотрудника офиса; офис и чужие id — без изменений. */
export function toggleManagedObject(
  buildings: readonly BuildingOption[],
  managed: readonly string[],
  id: string,
): string[] {
  const objectIds = new Set(buildings.filter((building) => !isOfficeBuilding(building)).map((building) => building.id));
  const clean = [...new Set(managed.filter((item) => objectIds.has(item)))];
  if (!objectIds.has(id)) return clean;
  return clean.includes(id) ? clean.filter((item) => item !== id) : [...clean, id];
}
