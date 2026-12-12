import { db } from "@/lib/db";

/** Стоит ли у организации «Режим работ». Сбой чтения — не блокируем людей. */
export async function isOrganizationInMaintenance(organizationId: string | null | undefined): Promise<boolean> {
  if (!organizationId) return false;
  const row = await db.organization
    .findUnique({ where: { id: organizationId }, select: { maintenanceMode: true } })
    .catch(() => null);
  return row?.maintenanceMode === true;
}
