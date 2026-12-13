/**
 * «Руководит объектами» у сотрудника офиса (2026-12-13, владелец: «в офисе все
 * руководители объектов»). Чистые правила без Prisma — для маршрутов и тестов.
 * Модель: `User.managedBuildingIds`, видимость — `scopeBuildingIds`
 * (building-scope.ts). Дизайн: .agent/tasks/office-managed-objects-2026-12-13/spec.md
 */

export type ManagedChangeRefusal = "self" | "accountOwner";

export const MANAGED_CHANGE_ERRORS: Record<ManagedChangeRefusal, string> = {
  self: "Свои объекты руководства изменить нельзя",
  accountOwner: "Владельца аккаунта нельзя ограничить объектами",
};

export function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/**
 * Кому нельзя менять объекты руководства (null — можно): себе — иначе
 * руководитель сам отрежет себе компанию (или расширит свои права); владельцу
 * аккаунта — сужать до объектов, иначе тариф и настройки компании некому вести.
 */
export function managedChangeRefusal(input: {
  before: readonly string[];
  after: readonly string[];
  isSelf: boolean;
  isAccountOwner: boolean;
}): ManagedChangeRefusal | null {
  if (sameIdSet(input.before, input.after)) return null;
  if (input.isSelf) return "self";
  if (input.isAccountOwner && input.after.length > 0) return "accountOwner";
  return null;
}
