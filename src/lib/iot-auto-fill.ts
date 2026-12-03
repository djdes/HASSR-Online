/**
 * Helpers for IoT-driven journal auto-fill. Tuya cron collects device
 * readings → these helpers mirror the same readings into the modern
 * JournalDocumentEntry tables so the grid journals (cold_equipment_control,
 * climate_control) light up their «сегодня» cells without anyone typing.
 *
 * Idempotent: each function re-reads the current entry, merges in the new
 * reading, and upserts. The row is the manager's own: every key already
 * there stays, and a reading only fills an EMPTY cell — a value typed by a
 * person (or an earlier reading of the same day) is never overwritten.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  normalizeColdEquipmentDocumentConfig,
} from "@/lib/cold-equipment-document";
import { orgLocalHour, pickColdSensorSlotKeys } from "@/lib/cold-sensor-autofill";
import { orgTodayKey } from "@/lib/timezone";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  normalizeClimateDocumentConfig,
} from "@/lib/climate-document";

function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
}

function toPrismaJsonValue(
  value: unknown
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const isEmptyReading = (value: unknown) =>
  value === null || value === undefined || value === "";

/** Прежние ключи строки как есть, без служебного маркера сида. */
function baseOf(existingData: unknown): Record<string, unknown> {
  const { _autoSeeded: _seeded, ...base } = asRecord(existingData);
  void _seeded;
  return {
    ...base,
    responsibleTitle: typeof base.responsibleTitle === "string" ? base.responsibleTitle : null,
  };
}

/**
 * Показание датчика в строку холодильников. Строка — руководителя, в ней
 * бывают его ручные замеры, фото дисплея и комментарии: все прежние ключи
 * сохраняются, датчик заполняет только пустые клетки и не перекрывает
 * «обсл»/«рем». Null — писать нечего (2026-11-26: раньше строка
 * собиралась заново из четырёх полей и ручной замер перетирался).
 */
export function mergeIotColdEquipmentReading(
  existingData: unknown,
  itemIds: string[],
  temperature: number
): Record<string, unknown> | null {
  const base = baseOf(existingData);
  const temperatures = { ...asRecord(base.temperatures) };
  const statuses = asRecord(base.statuses);
  let changed = false;
  for (const itemId of itemIds) {
    if (statuses[itemId] || !isEmptyReading(temperatures[itemId])) continue;
    temperatures[itemId] = temperature;
    changed = true;
  }
  return changed ? { ...base, temperatures } : null;
}

/** То же для климата: слот ближайшего времени контроля, только пустые значения. */
export function mergeIotClimateReading(
  existingData: unknown,
  readings: { roomId: string; temperature: number | null; humidity: number | null }[],
  slot: string
): Record<string, unknown> | null {
  const base = baseOf(existingData);
  const measurements = { ...asRecord(base.measurements) };
  let changed = false;
  for (const reading of readings) {
    const room = { ...asRecord(measurements[reading.roomId]) };
    const previous = asRecord(room[slot]);
    const next = { ...previous };
    for (const field of ["temperature", "humidity"] as const) {
      if (isEmptyReading(previous[field]) && reading[field] !== null) {
        next[field] = reading[field];
        changed = true;
      } else if (!(field in next)) {
        next[field] = null;
      }
    }
    room[slot] = next;
    measurements[reading.roomId] = room;
  }
  return changed ? { ...base, measurements } : null;
}

/**
 * Upsert today's cold_equipment_control entry for every active doc that
 * lists this equipment by `sourceEquipmentId`. Merges the new reading
 * into the existing row (`mergeIotColdEquipmentReading`): manual entries,
 * photos and comments stay intact, only empty cells are filled.
 *
 * Returns the number of documents touched.
 */
export async function autofillColdEquipmentReading(args: {
  organizationId: string;
  equipmentId: string;
  temperature: number;
  systemUserId: string;
  now?: Date;
}): Promise<number> {
  const now = args.now ?? new Date();
  const organization = await db.organization.findUnique({
    where: { id: args.organizationId },
    select: { timezone: true },
  });
  const timezone = organization?.timezone || "Europe/Moscow";
  const todayStart = new Date(`${orgTodayKey(timezone, now)}T00:00:00.000Z`);

  const docs = await db.journalDocument.findMany({
    where: {
      organizationId: args.organizationId,
      status: "active",
      template: { code: COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE },
      dateFrom: { lte: todayStart },
      dateTo: { gte: todayStart },
    },
    select: { id: true, config: true, responsibleUserId: true },
  });

  let touched = 0;
  for (const doc of docs) {
    const config = normalizeColdEquipmentDocumentConfig(doc.config);
    const matching = config.equipment.filter(
      (item) => item.sourceEquipmentId === args.equipmentId || item.id === args.equipmentId
    );
    if (matching.length === 0) continue;
    const employeeId = doc.responsibleUserId ?? args.systemUserId;

    const existing = await db.journalDocumentEntry.findUnique({
      where: {
        documentId_employeeId_date: {
          documentId: doc.id,
          employeeId,
          date: todayStart,
        },
      },
      select: { data: true },
    });
    // Холодильник на обслуживании/в ремонте («обсл»/«рем») — датчик не пишет поверх отметки.
    const slotKeys = pickColdSensorSlotKeys(doc.config, args.equipmentId, orgLocalHour(timezone, now));
    const nextData = mergeIotColdEquipmentReading(
      existing?.data ?? null,
      slotKeys,
      args.temperature
    );
    if (!nextData) continue;

    await db.journalDocumentEntry.upsert({
      where: {
        documentId_employeeId_date: {
          documentId: doc.id,
          employeeId,
          date: todayStart,
        },
      },
      create: {
        documentId: doc.id,
        employeeId,
        date: todayStart,
        data: toPrismaJsonValue(nextData),
      },
      update: { data: toPrismaJsonValue(nextData) },
    });
    touched += 1;
  }
  return touched;
}

/**
 * Climate: upsert today's entry with temperature + humidity, snapped to
 * the document's closest control-time slot. Only empty values of the slot
 * are filled (`mergeIotClimateReading`): the first reading — or a value a
 * person typed — stays.
 */
export async function autofillClimateReading(args: {
  organizationId: string;
  equipmentId: string;
  temperature: number;
  humidity: number | null;
  systemUserId: string;
  now?: Date;
}): Promise<number> {
  const now = args.now ?? new Date();
  const todayStart = utcDayStart(now);

  const docs = await db.journalDocument.findMany({
    where: {
      organizationId: args.organizationId,
      status: "active",
      template: { code: CLIMATE_DOCUMENT_TEMPLATE_CODE },
      dateFrom: { lte: todayStart },
      dateTo: { gte: todayStart },
    },
    select: { id: true, config: true },
  });

  let touched = 0;
  for (const doc of docs) {
    const config = normalizeClimateDocumentConfig(doc.config);
    // Rooms don't have sourceEquipmentId today — feature ready for the
    // day admin binds a Tuya device per room, but we silently no-op for
    // now. Touching all rooms blindly would be wrong (different fridges
    // ≠ different climate rooms).
    type MaybeBound = { sourceEquipmentId?: string | null };
    const matching = config.rooms.filter(
      (room) =>
        (room as unknown as MaybeBound).sourceEquipmentId ===
        args.equipmentId
    );
    if (matching.length === 0) continue;

    const times = config.controlTimes.length
      ? config.controlTimes
      : ["10:00", "17:00"];
    const nearestTime = pickNearestSlot(times, now);

    const existing = await db.journalDocumentEntry.findUnique({
      where: {
        documentId_employeeId_date: {
          documentId: doc.id,
          employeeId: args.systemUserId,
          date: todayStart,
        },
      },
      select: { data: true },
    });
    const nextData = mergeIotClimateReading(
      existing?.data ?? null,
      matching.map((room) => ({
        roomId: room.id,
        temperature: room.temperature.enabled ? args.temperature : null,
        humidity: room.humidity.enabled ? args.humidity : null,
      })),
      nearestTime
    );
    if (!nextData) continue;

    await db.journalDocumentEntry.upsert({
      where: {
        documentId_employeeId_date: {
          documentId: doc.id,
          employeeId: args.systemUserId,
          date: todayStart,
        },
      },
      create: {
        documentId: doc.id,
        employeeId: args.systemUserId,
        date: todayStart,
        data: toPrismaJsonValue(nextData),
      },
      update: { data: toPrismaJsonValue(nextData) },
    });
    touched += 1;
  }
  return touched;
}

function pickNearestSlot(slots: string[], now: Date): string {
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  let best = slots[0];
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const slot of slots) {
    const [hh, mm] = slot.split(":").map((s) => Number(s) || 0);
    const diff = Math.abs(hh * 60 + mm - nowMin);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = slot;
    }
  }
  return best;
}
