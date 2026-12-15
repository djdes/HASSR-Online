/**
 * Data of a shared tablet bound to objects (owner, 2026-12-15: «без сети —
 * только этот же объект, без возможности выбрать другой»). The offline pack
 * of such a tablet keeps only its objects: their points, the journal
 * documents and the equipment/rooms of those objects plus the shared ones
 * (no object), and the people who may fill them. A tablet of the whole
 * organization keeps everything — its object is chosen in the tablet settings.
 *
 * Pure: no Prisma, no browser — for `node --test` and for both sides.
 */
import type { OfflinePack, OfflinePackKiosk } from "./types";

export function restrictOfflinePackToPoints(pack: OfflinePack, pointIds: readonly string[]): OfflinePack {
  const wanted = new Set(pointIds.filter((id) => typeof id === "string" && id.length > 0));
  if (wanted.size === 0) return pack;
  const here = (buildingId: string | null) => buildingId === null || wanted.has(buildingId);

  const points = (pack.points ?? []).filter((point) => wanted.has(point.id));
  const journals = pack.journals
    .map((journal) => ({ ...journal, documents: journal.documents.filter((document) => here(document.buildingId)) }))
    .filter((journal) => journal.documents.length > 0);
  const objects = pack.objects.filter((object) => here(object.buildingId));

  const people = new Set<string>([pack.user.id]);
  for (const journal of journals) for (const document of journal.documents) for (const id of document.employeeIds) people.add(id);
  for (const object of objects) for (const id of object.employeeIds) people.add(id);
  for (const point of points) for (const id of point.employeeIds) people.add(id);

  const point = pack.point && wanted.has(pack.point.id) ? pack.point : points[0] ? { id: points[0].id, name: points[0].name } : null;

  return {
    ...pack,
    employees: pack.employees.filter((employee) => people.has(employee.id)),
    journals,
    objects,
    point,
    points,
  };
}

/** The pack of a linked shared tablet: only its objects and the `kiosk` mark the offline screen goes by. */
export function kioskOfflinePack(pack: OfflinePack, kiosk: OfflinePackKiosk): OfflinePack {
  const pointIds = kiosk.pointIds.filter((id) => typeof id === "string" && id.length > 0);
  const mark: OfflinePackKiosk = { label: kiosk.label, pointIds };
  if (pointIds.length > 0 && kiosk.pointNames?.length) mark.pointNames = kiosk.pointNames;
  return { ...restrictOfflinePackToPoints(pack, pointIds), kiosk: mark };
}
