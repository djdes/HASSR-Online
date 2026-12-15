import { loadQrPointScope, type QrPointScope } from "@/lib/qr-point-roster";

/**
 * Области точек планшета для проверки «сотрудник работает здесь»: по одной
 * на каждый объект планшета. Пустой список — фильтра нет (вся организация
 * или точки выключены).
 */
export async function loadKioskPointScopes(
  organizationId: string,
  buildingIds: readonly string[],
): Promise<Array<NonNullable<QrPointScope>>> {
  const scopes = await Promise.all(buildingIds.map((id) => loadQrPointScope(organizationId, id)));
  return scopes.filter((scope): scope is NonNullable<QrPointScope> => scope !== null);
}
