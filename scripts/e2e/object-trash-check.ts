/*
 * Trash for equipment and rooms (2026-12-11, .agent/tasks/acceptance-fields-and-object-trash-2026-12-11):
 *   • deleting equipment keeps a snapshot; restore brings back the same id, sensor mappings,
 *     run sessions and the journal entries' links;
 *   • equipment whose area is gone is not restored; a room whose name is taken is not restored;
 *   • rooms come back with their cleaning settings;
 *   • other organizations' trash is not reachable; purge and the 30-day cleanup delete snapshots.
 * Builds its own organizations in the local database and removes them.
 *
 *   npx tsx scripts/e2e/object-trash-check.ts
 */
import "./env";

import { db } from "@/lib/db";
import {
  listObjectTrash,
  purgeExpiredObjectTrashEverywhere,
  purgeTrashedObjects,
  restoreTrashedObjects,
  trashEquipment,
  trashRooms,
} from "@/lib/object-trash.server";

const TAG = `otchk${Date.now().toString(36)}`;
const orgIds: string[] = [];
let failed = 0;

function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
}

async function main() {
  const org = await db.organization.create({ data: { name: `Корзина ${TAG}`, type: "restaurant" } });
  const other = await db.organization.create({ data: { name: `Чужая ${TAG}`, type: "restaurant" } });
  orgIds.push(org.id, other.id);
  const user = await db.user.create({
    data: { email: `${TAG}@example.test`, name: "Владелец", passwordHash: "x", role: "owner", organizationId: org.id },
  });
  const point = await db.building.create({ data: { organizationId: org.id, name: "Цех А" } });
  const area = await db.area.create({ data: { organizationId: org.id, name: "Холодный цех", buildingId: point.id } });
  const template = await db.journalTemplate.upsert({
    where: { code: "cold_equipment_control" },
    update: {},
    create: { code: "cold_equipment_control", name: "cold_equipment_control", fields: [] },
  });
  const fridge = await db.equipment.create({
    data: { name: "Холодильник №1", type: "fridge", areaId: area.id, tempMin: 2, tempMax: 6, fillerUserIds: [user.id] },
  });
  await db.equipmentSensorMapping.create({
    data: { equipmentId: fridge.id, templateId: template.id, fieldKey: "temperature", readingType: "temperature" },
  });
  await db.equipmentRunSession.create({
    data: { equipmentId: fridge.id, organizationId: org.id, startedAt: new Date("2026-12-01T08:00:00Z"), startedById: user.id },
  });
  const entry = await db.journalEntry.create({
    data: { templateId: template.id, organizationId: org.id, equipmentId: fridge.id, filledById: user.id, data: { temperature: 4 } },
  });

  // Equipment: trash → gone, entry unlinked → restore → everything back.
  const [trashId] = await trashEquipment({ organizationId: org.id, equipmentIds: [fridge.id], actorId: user.id });
  check("equipment is deleted", (await db.equipment.findUnique({ where: { id: fridge.id } })) === null);
  check("journal entry lost the link", (await db.journalEntry.findUnique({ where: { id: entry.id } }))?.equipmentId === null);
  const listed = await listObjectTrash({ organizationId: org.id, kind: "equipment" });
  check("trash lists the equipment with 30 days left", listed.length === 1 && listed[0].name === "Холодильник №1" && listed[0].daysLeft === 30, listed);
  check("another organization's trash is empty", (await listObjectTrash({ organizationId: other.id })).length === 0);
  const foreign = await restoreTrashedObjects({ organizationId: other.id, ids: [trashId] });
  check("another organization cannot restore it", foreign.length === 0);

  const [restored] = await restoreTrashedObjects({ organizationId: org.id, ids: [trashId] });
  check("equipment restored", restored?.ok === true, restored);
  const back = await db.equipment.findUnique({
    where: { id: fridge.id },
    include: { sensorMappings: true, runSessions: true },
  });
  check("same id, fields and filler list", back?.name === "Холодильник №1" && back.tempMax === 6 && back.fillerUserIds[0] === user.id);
  check("sensor mapping and run session are back", back?.sensorMappings.length === 1 && back.runSessions.length === 1);
  check("journal entry points to the equipment again", (await db.journalEntry.findUnique({ where: { id: entry.id } }))?.equipmentId === fridge.id);
  check("trash record is gone after restore", (await db.trashedObject.count({ where: { id: trashId } })) === 0);

  // Equipment without its area is not restored.
  const lonelyArea = await db.area.create({ data: { organizationId: org.id, name: "Временный цех", buildingId: point.id } });
  const lamp = await db.equipment.create({ data: { name: "УФ-лампа", type: "uv_lamp", areaId: lonelyArea.id } });
  const [lampTrash] = await trashEquipment({ organizationId: org.id, equipmentIds: [lamp.id], actorId: user.id });
  await db.area.delete({ where: { id: lonelyArea.id } });
  const [noArea] = await restoreTrashedObjects({ organizationId: org.id, ids: [lampTrash] });
  check("equipment without its area is not restored", noArea?.ok === false && noArea.error === "areaMissing", noArea);

  // Rooms: cleaning settings come back; a taken name blocks the restore.
  const room = await db.room.create({
    data: { buildingId: point.id, name: "Мойка", kind: "wash", detergent: "Хлорамин", currentDays: 31 },
  });
  const [roomTrash] = await trashRooms({ organizationId: org.id, roomIds: [room.id], actorId: user.id });
  check("room is deleted", (await db.room.findUnique({ where: { id: room.id } })) === null);
  const twin = await db.room.create({ data: { buildingId: point.id, name: "Мойка" } });
  const [taken] = await restoreTrashedObjects({ organizationId: org.id, ids: [roomTrash] });
  check("a taken room name blocks the restore", taken?.ok === false && taken.error === "nameTaken", taken);
  await db.room.delete({ where: { id: twin.id } });
  const [roomBack] = await restoreTrashedObjects({ organizationId: org.id, ids: [roomTrash] });
  const roomRow = await db.room.findUnique({ where: { id: room.id } });
  check("room restored with cleaning settings", roomBack?.ok === true && roomRow?.detergent === "Хлорамин" && roomRow.currentDays === 31, roomRow);

  // Purge: by id and the 30-day cleanup.
  const purged = await purgeTrashedObjects({ organizationId: org.id, ids: [lampTrash] });
  check("purge deletes the snapshot", purged === 1 && (await db.trashedObject.count({ where: { id: lampTrash } })) === 0);
  const [oldTrash] = await trashRooms({ organizationId: org.id, roomIds: [room.id], actorId: user.id });
  await db.trashedObject.update({ where: { id: oldTrash }, data: { deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });
  const freshRoom = await db.room.create({ data: { buildingId: point.id, name: "Склад" } });
  const [freshTrash] = await trashRooms({ organizationId: org.id, roomIds: [freshRoom.id], actorId: user.id });
  await purgeExpiredObjectTrashEverywhere();
  check(
    "30-day cleanup removes only old snapshots",
    (await db.trashedObject.count({ where: { id: oldTrash } })) === 0 && (await db.trashedObject.count({ where: { id: freshTrash } })) === 1,
  );
}

main()
  .catch((error) => {
    failed += 1;
    console.error(error);
  })
  .finally(async () => {
    await db.journalEntry.deleteMany({ where: { organizationId: { in: orgIds } } }).catch(() => undefined);
    await db.user.deleteMany({ where: { organizationId: { in: orgIds } } }).catch(() => undefined);
    await db.organization.deleteMany({ where: { id: { in: orgIds } } }).catch(() => undefined);
    await db.$disconnect();
    console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
    process.exit(failed === 0 ? 0 : 1);
  });
