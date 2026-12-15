/**
 * Объекты общего планшета (2026-12-15, владелец): при входе по почте в
 * приложении руководитель отмечает объекты планшета — все разом или
 * несколько галочками. Чистые функции — без Prisma, для `node --test`.
 *
 * Хранение (`KioskDevice`): `buildingIds` — отмеченные объекты, `buildingId` —
 * первый из них (старые места чтения). Пусто в обоих — все объекты
 * организации; `buildingIds` пуст, а `buildingId` задан — старый планшет
 * одной точки.
 */

export type KioskDeviceBuildings = {
  buildingId: string | null;
  buildingIds?: readonly string[] | null;
};

/** Объекты, с которыми работает планшет; пустой список — вся организация. */
export function kioskBuildingIds(device: KioskDeviceBuildings): string[] {
  const list = Array.from(new Set((device.buildingIds ?? []).filter((id): id is string => typeof id === "string" && id.length > 0)));
  if (list.length > 0) return list;
  return device.buildingId ? [device.buildingId] : [];
}

/** Что записать в планшет за выбранные объекты (пусто — вся организация). */
export function kioskBuildingColumns(ids: readonly string[]): { buildingId: string | null; buildingIds: string[] } {
  const unique = Array.from(new Set(ids.filter((id) => typeof id === "string" && id.length > 0)));
  return { buildingId: unique[0] ?? null, buildingIds: unique };
}

/**
 * Объект, на который открывают доступ проверяющему с планшета: у планшета
 * одного объекта — он, у планшета всей организации — вся организация (null),
 * у планшета нескольких объектов — выбранный на экране (обязателен).
 */
export function kioskInspectionBuilding(
  deviceIds: readonly string[],
  requested: string | null | undefined,
): { ok: true; buildingId: string | null } | { ok: false } {
  if (deviceIds.length === 0) return { ok: true, buildingId: null };
  if (deviceIds.length === 1) return { ok: true, buildingId: deviceIds[0] };
  if (requested && deviceIds.includes(requested)) return { ok: true, buildingId: requested };
  return { ok: false };
}
