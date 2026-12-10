import { isOfficeBuilding } from "@/lib/building-scope";

/**
 * Окна страницы сотрудников, которые открываются по адресу (2026-12-01):
 * `?add=` — добавление (в офис, на объект или руководителя на всю компанию),
 * `?edit=` — правка человека, на которого нажали на странице «Офис». Чистые
 * функции: их читают страница «Офис», страница сотрудников и тесты.
 */

const STAFF_HREF = "/settings/users";

/** `?add=leader` — руководитель на всю компанию, без места (компания без офиса). */
const ADD_LEADER = "leader";

export type StaffAddIntent = { categoryKey: "management" | "staff"; buildingIds: string[] };

/**
 * Что открыть по `?add=`: офис — «Руководство» в офисе, объект — «Сотрудники»
 * на объекте, `leader` — «Руководство» без места; чужое или удалённое место —
 * ничего.
 */
export function resolveStaffAddIntent(
  add: string | null | undefined,
  buildings: ReadonlyArray<{ id: string; kind?: string | null }>,
): StaffAddIntent | null {
  if (!add) return null;
  if (add === ADD_LEADER) return { categoryKey: "management", buildingIds: [] };
  const building = buildings.find((item) => item.id === add);
  if (!building) return null;
  return { categoryKey: isOfficeBuilding(building) ? "management" : "staff", buildingIds: [building.id] };
}

/**
 * «Добавить» в блоке «Руководство» страницы «Офис»: при офисе — в офис (как
 * раньше), без офиса — руководитель на всю компанию. `place` ставит шапку на
 * всю компанию, чтобы она не ушла на объект, пока открывается окно.
 */
export function officeAddLeaderHref(officeId: string | null): string {
  if (!officeId) return `${STAFF_HREF}?place=all&add=${ADD_LEADER}`;
  const id = encodeURIComponent(officeId);
  return `${STAFF_HREF}?place=${id}&add=${id}`;
}

/**
 * Окно правки человека на странице сотрудников: карточка руководителя на
 * «Офисе» (шапка — вся компания) и плитки людей объекта (2026-12-10: шапка
 * остаётся на объекте, `placeId`).
 */
export function staffEditHref(userId: string, placeId?: string | null): string {
  const place = placeId ? encodeURIComponent(placeId) : "all";
  return `${STAFF_HREF}?place=${place}&edit=${encodeURIComponent(userId)}`;
}

/** «Добавить сотрудника» объекта — окно добавления на странице сотрудников, объект уже выбран. */
export function pointStaffAddHref(pointId: string): string {
  const id = encodeURIComponent(pointId);
  return `${STAFF_HREF}?place=${id}&add=${id}`;
}

/** Все сотрудники объекта — страница сотрудников с объектом в шапке. */
export function pointStaffHref(pointId: string): string {
  return `${STAFF_HREF}?place=${encodeURIComponent(pointId)}`;
}

/** Кого открыть по `?edit=`: только человека из списка, видимого руководителю. */
export function resolveStaffEditTarget<T extends { id: string }>(
  edit: string | null | undefined,
  employees: readonly T[],
): T | null {
  if (!edit) return null;
  return employees.find((employee) => employee.id === edit) ?? null;
}
