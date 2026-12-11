import { db } from "@/lib/db";

import { qrObject, type QrObject } from "./qr-object-name";

/** Объект QR (`qrObject`): здания организации одним запросом. */
export async function loadQrObject(organizationId: string, buildingIds: readonly string[]): Promise<QrObject> {
  const buildings = await db.building.findMany({
    where: { organizationId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, journalName: true, kind: true },
  });
  return qrObject(buildings, buildingIds);
}
