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

/**
 * Привязка нового планшета на сайте (владелец, 2026-12-15: «проверить, что
 * можно подключить планшет к организации, помимо точечно к объектам»):
 * «Вся организация» или отмеченные объекты.
 */
export type KioskBindingChoice = { all: true } | { all: false; ids: readonly string[] };

/**
 * Что отправить в `/api/kiosk/enroll` как `buildingIds`: вся организация —
 * пустой список; у руководителя точки «все мои объекты» — его объекты списком
 * (планшет всей организации заводит только офис). null — ничего не выбрано.
 */
export function kioskEnrollBuildingIds(
  choice: KioskBindingChoice,
  options: { objectIds: readonly string[]; pointScoped: boolean },
): string[] | null {
  if (choice.all) return options.pointScoped ? [...options.objectIds] : [];
  const ids = options.objectIds.filter((id) => choice.ids.includes(id));
  return ids.length > 0 ? ids : null;
}

/**
 * К чему привязан планшет — для списка на сайте: null — вся организация,
 * иначе названия его объектов (удалённый объект — без названия, пропускаем).
 */
export function kioskBindingNames(device: KioskDeviceBuildings, names: ReadonlyMap<string, string>): string[] | null {
  const ids = kioskBuildingIds(device);
  if (ids.length === 0) return null;
  return ids.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
}
