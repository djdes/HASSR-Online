import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { ensureRoomMirrorArea, deleteRoomMirrorArea } from "@/lib/area-building-sync";
import { isFryerEquipmentType } from "@/lib/fryer-oil-equipment-link";
import { syncFryerOilDocumentsSafe } from "@/lib/fryer-oil-equipment-sync";
import {
  trashDaysLeft,
  trashPurgeCutoff,
  type ObjectRestoreError,
  type TrashedObjectKind,
  type TrashedObjectView,
} from "@/lib/object-trash";

/**
 * Корзина оборудования и помещений (spec acceptance-fields-and-object-trash-2026-12-11).
 * Объект удаляется как раньше, а его снимок лежит в `TrashedObject` 30 дней.
 */

type EquipmentSnapshot = {
  equipment: Record<string, unknown>;
  sensorMappings: Record<string, unknown>[];
  runSessions: Record<string, unknown>[];
  journalEntryIds: string[];
};

type RoomSnapshot = { room: Record<string, unknown> };

function plain<T>(value: T): Prisma.InputJsonValue {
  // Даты — ISO-строками: Prisma принимает их обратно при создании.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Оборудование организации в корзину. Возвращает id записей корзины. */
export async function trashEquipment(params: {
  organizationId: string;
  equipmentIds: readonly string[];
  actorId: string | null;
}): Promise<string[]> {
  const items = await db.equipment.findMany({
    where: { id: { in: [...params.equipmentIds] }, area: { organizationId: params.organizationId } },
    include: {
      area: { select: { buildingId: true } },
      sensorMappings: true,
      runSessions: true,
      journalEntries: { select: { id: true } },
    },
  });
  const trashed: string[] = [];
  let fryer = false;
  for (const item of items) {
    const { area, sensorMappings, runSessions, journalEntries, ...equipment } = item;
    const snapshot: EquipmentSnapshot = {
      equipment,
      sensorMappings,
      runSessions,
      journalEntryIds: journalEntries.map((entry) => entry.id),
    };
    const [record] = await db.$transaction([
      db.trashedObject.create({
        data: {
          organizationId: params.organizationId,
          kind: "equipment",
          name: item.name,
          buildingId: area.buildingId,
          snapshot: plain(snapshot),
          deletedById: params.actorId,
        },
        select: { id: true },
      }),
      db.equipment.delete({ where: { id: item.id } }),
    ]);
    trashed.push(record.id);
    if (isFryerEquipmentType(item.type)) fryer = true;
  }
  // Удалённая фритюрница — связь в журнале фритюра снимается, имя остаётся.
  if (fryer) await syncFryerOilDocumentsSafe(params.organizationId);
  return trashed;
}

/** Помещения организации в корзину. */
export async function trashRooms(params: {
  organizationId: string;
  roomIds: readonly string[];
  actorId: string | null;
}): Promise<string[]> {
  const rooms = await db.room.findMany({
    where: { id: { in: [...params.roomIds] }, building: { organizationId: params.organizationId } },
  });
  const trashed: string[] = [];
  for (const room of rooms) {
    const snapshot: RoomSnapshot = { room };
    const [record] = await db.$transaction([
      db.trashedObject.create({
        data: {
          organizationId: params.organizationId,
          kind: "room",
          name: room.name,
          buildingId: room.buildingId,
          snapshot: plain(snapshot),
          deletedById: params.actorId,
        },
        select: { id: true },
      }),
      db.room.delete({ where: { id: room.id } }),
    ]);
    trashed.push(record.id);
    // Зеркальный цех удаляется, только если к нему ничего не привязано.
    await deleteRoomMirrorArea({ organizationId: params.organizationId, buildingId: room.buildingId, name: room.name });
  }
  return trashed;
}

/** Содержимое корзины, свежие сверху. `canSee` — точка объекта доступна человеку. */
export async function listObjectTrash(params: {
  organizationId: string;
  kind?: TrashedObjectKind | null;
  canSee?: (buildingId: string | null) => boolean;
  now?: Date;
}): Promise<TrashedObjectView[]> {
  const rows = await db.trashedObject.findMany({
    where: { organizationId: params.organizationId, ...(params.kind ? { kind: params.kind } : {}) },
    orderBy: { deletedAt: "desc" },
    take: 1000,
    select: { id: true, kind: true, name: true, buildingId: true, deletedAt: true },
  });
  const now = params.now ?? new Date();
  return rows
    .filter((row) => !params.canSee || params.canSee(row.buildingId))
    .map((row) => ({
      id: row.id,
      kind: row.kind === "room" ? "room" : "equipment",
      name: row.name,
      buildingId: row.buildingId,
      deletedAt: row.deletedAt.toISOString(),
      daysLeft: trashDaysLeft(row.deletedAt, now),
    }));
}

export type ObjectRestoreResult = { id: string; name: string; ok: true } | { id: string; name: string; ok: false; error: ObjectRestoreError };

async function restoreEquipment(organizationId: string, snapshot: EquipmentSnapshot): Promise<ObjectRestoreError | null> {
  const equipment = snapshot.equipment as { id: string; areaId: string; type?: string };
  const area = await db.area.findFirst({ where: { id: equipment.areaId, organizationId }, select: { id: true } });
  if (!area) return "areaMissing";
  if (await db.equipment.findUnique({ where: { id: equipment.id }, select: { id: true } })) return "idTaken";

  const templateIds = new Set(
    (
      await db.journalTemplate.findMany({
        where: { id: { in: snapshot.sensorMappings.map((item) => String(item.templateId)) } },
        select: { id: true },
      })
    ).map((item) => item.id)
  );
  await db.$transaction([
    db.equipment.create({ data: snapshot.equipment as Prisma.EquipmentUncheckedCreateInput }),
    db.equipmentSensorMapping.createMany({
      data: snapshot.sensorMappings.filter((item) => templateIds.has(String(item.templateId))) as Prisma.EquipmentSensorMappingCreateManyInput[],
      skipDuplicates: true,
    }),
    db.equipmentRunSession.createMany({
      data: snapshot.runSessions as Prisma.EquipmentRunSessionCreateManyInput[],
      skipDuplicates: true,
    }),
    // Записи журналов, где ссылку обнулило удаление, снова указывают на оборудование.
    db.journalEntry.updateMany({
      where: { id: { in: snapshot.journalEntryIds }, organizationId, equipmentId: null },
      data: { equipmentId: equipment.id },
    }),
  ]);
  if (equipment.type && isFryerEquipmentType(equipment.type)) await syncFryerOilDocumentsSafe(organizationId);
  return null;
}

async function restoreRoom(organizationId: string, snapshot: RoomSnapshot): Promise<ObjectRestoreError | null> {
  const room = snapshot.room as { id: string; buildingId: string; name: string };
  const building = await db.building.findFirst({ where: { id: room.buildingId, organizationId }, select: { id: true } });
  if (!building) return "buildingMissing";
  if (await db.room.findUnique({ where: { id: room.id }, select: { id: true } })) return "idTaken";
  if (await db.room.findFirst({ where: { buildingId: room.buildingId, name: room.name }, select: { id: true } })) {
    return "nameTaken";
  }
  await db.room.create({ data: snapshot.room as Prisma.RoomUncheckedCreateInput });
  await ensureRoomMirrorArea({ organizationId, room });
  return null;
}

/** Восстановить записи корзины. `canRestore` — проверка точки объекта для человека. */
export async function restoreTrashedObjects(params: {
  organizationId: string;
  ids: readonly string[];
  canRestore?: (buildingId: string | null) => boolean;
}): Promise<ObjectRestoreResult[]> {
  const rows = await db.trashedObject.findMany({
    where: { organizationId: params.organizationId, id: { in: [...params.ids] } },
  });
  const results: ObjectRestoreResult[] = [];
  for (const row of rows) {
    if (params.canRestore && !params.canRestore(row.buildingId)) {
      results.push({ id: row.id, name: row.name, ok: false, error: "notFound" });
      continue;
    }
    const error =
      row.kind === "room"
        ? await restoreRoom(params.organizationId, row.snapshot as unknown as RoomSnapshot)
        : await restoreEquipment(params.organizationId, row.snapshot as unknown as EquipmentSnapshot);
    if (error) {
      results.push({ id: row.id, name: row.name, ok: false, error });
      continue;
    }
    await db.trashedObject.delete({ where: { id: row.id } });
    results.push({ id: row.id, name: row.name, ok: true });
  }
  return results;
}

/** Удалить насовсем: выбранные записи, весь вид или всю корзину; `before` — только старше даты. */
export async function purgeTrashedObjects(params: {
  organizationId: string | null;
  ids?: readonly string[] | null;
  kind?: TrashedObjectKind | null;
  before?: Date;
}): Promise<number> {
  const where: Prisma.TrashedObjectWhereInput = {
    ...(params.organizationId ? { organizationId: params.organizationId } : {}),
    ...(params.ids ? { id: { in: [...params.ids] } } : {}),
    ...(params.kind ? { kind: params.kind } : {}),
    ...(params.before ? { deletedAt: { lt: params.before } } : {}),
  };
  const result = await db.trashedObject.deleteMany({ where });
  return result.count;
}

/** Ежедневная уборка: всё, что пролежало в корзине дольше 30 дней. */
export async function purgeExpiredObjectTrashEverywhere(now = new Date()): Promise<number> {
  return purgeTrashedObjects({ organizationId: null, before: trashPurgeCutoff(now) });
}
