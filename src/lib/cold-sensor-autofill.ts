import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  coldReadingSlotKey,
  getColdEquipmentReadingCount,
  normalizeColdEquipmentEntryData,
  type ColdEquipmentReadingModeId,
} from "@/lib/cold-equipment-document";
import { isAutoSeededEntry } from "@/lib/journal-entry-filters";
import { isUvLampEquipment } from "@/lib/uv-lamp";

export const COLD_SENSOR_JOURNAL_CODE = COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE;
export const SENSOR_AUTOFILL_LOCKED_CODE = "sensor_autofill_locked";
export const SENSOR_AUTOFILL_LOCKED_MESSAGE =
  "Журнал переведён на автозаполнение с датчика — изменять показания вручную нельзя.";
export const SENSOR_AUTOFILL_NO_DEVICE_CODE = "sensor_device_required";
export const SENSOR_AUTOFILL_NO_DEVICE_MESSAGE =
  "Подключите датчик температуры к холодильному оборудованию в разделе «Настройки → Оборудование» (или отправьте замер через API датчиков), чтобы включить автозаполнение с датчика.";

export type SensorEquipmentCandidate = {
  id: string;
  name: string;
  type?: string | null;
  lampLifetimeHours?: number | null;
  lampModel?: string | null;
  tuyaDeviceId?: string | null;
  sensorMappings?: ReadonlyArray<{
    readingType: string;
    lastReadingAt?: Date | string | null;
    lastValue?: string | null;
  }>;
};

export type ConnectedColdSensorSummary = {
  equipmentId: string;
  name: string;
  buildingId: string | null;
  kind: "tuya" | "external";
  tuyaDeviceId: string | null;
  lastReadingAt: string | null;
  lastValue: string | null;
};

export type ColdSensorAutoFillClientInfo = {
  enabled: boolean;
  canToggle: boolean;
  connectedEquipmentIds: string[];
  connectedDeviceNames: string[];
};

/** Whether non-UV equipment has a paired Tuya device or a temperature sensor mapping. */
export function hasEquipmentConnectedSensor(equipment: SensorEquipmentCandidate): boolean {
  if (
    isUvLampEquipment({
      type: equipment.type ?? "",
      name: equipment.name,
    })
  ) {
    return false;
  }
  const hasTuya =
    typeof equipment.tuyaDeviceId === "string" && equipment.tuyaDeviceId.trim().length > 0;
  if (hasTuya) return true;
  return Boolean(equipment.sensorMappings?.some((m) => m.readingType === "temperature"));
}

/** Disabling is always allowed; enabling requires at least one configured temperature sensor. */
export function canEnableColdSensorAutoFill(args: {
  enabled: boolean;
  connectedDeviceCount: number;
}): { ok: true } | { ok: false; code: string; error: string } {
  if (!args.enabled) return { ok: true };
  if (args.connectedDeviceCount <= 0) {
    return {
      ok: false,
      code: SENSOR_AUTOFILL_NO_DEVICE_CODE,
      error: SENSOR_AUTOFILL_NO_DEVICE_MESSAGE,
    };
  }
  return { ok: true };
}

function sameNullableMap<V>(
  left: Record<string, V | null | undefined> | undefined,
  right: Record<string, V | null | undefined> | undefined
): boolean {
  const a = left ?? {};
  const b = right ?? {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const av = a[key] ?? null;
    const bv = b[key] ?? null;
    if (av !== bv) return false;
  }
  return true;
}

/** Preserve live sensor data when saving a comment from an older page. */
export function mergeColdSensorCorrections(current: unknown, incoming: unknown): Record<string, unknown> {
  const base = current as Record<string, unknown>;
  const { corrections } = normalizeColdEquipmentEntryData(incoming);
  return { ...base, corrections: corrections ?? {} };
}

/** Only corrections to an existing row are editable. Readings, statuses, photos and row identity must remain unchanged. */
export function isColdSensorEntryMutationAllowed(args: {
  existingData: unknown | null;
  nextData: unknown;
  entryMoved?: boolean;
}): boolean {
  if (args.entryMoved) return false;
  if (args.existingData === null || args.existingData === undefined) return false;
  if (
    typeof args.existingData !== "object" ||
    Array.isArray(args.existingData) ||
    isAutoSeededEntry(args.existingData)
  ) {
    return false;
  }
  if (
    args.nextData === null ||
    args.nextData === undefined ||
    typeof args.nextData !== "object" ||
    Array.isArray(args.nextData) ||
    isAutoSeededEntry(args.nextData)
  ) {
    return false;
  }

  const prev = normalizeColdEquipmentEntryData(args.existingData);
  const next = normalizeColdEquipmentEntryData(args.nextData);

  if (!sameNullableMap(prev.temperatures, next.temperatures)) return false;
  if (!sameNullableMap(prev.statuses, next.statuses)) return false;
  if (!sameNullableMap(prev.readingPhotos, next.readingPhotos)) return false;

  return true;
}

/** Organization-local hour for selecting the morning, afternoon or evening reading slot. */
export function orgLocalHour(timezone: string = "Europe/Moscow", now: Date = new Date()): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      hour: "2-digit",
    }).format(now);
    const parsed = Number(formatted);
    if (Number.isFinite(parsed)) return parsed % 24;
  } catch {
    /* fallback to UTC */
  }
  return now.getUTCHours();
}

/** Select one of 1/2/3 daily slots: the second starts at 14:00; three slots start at 00:00, 12:00 and 18:00. */
export function pickColdSensorSlotIndex(slotCount: number, hour: number): number {
  if (slotCount <= 1) return 0;
  const normalizedHour = ((Math.floor(hour) % 24) + 24) % 24;
  if (slotCount === 2) return normalizedHour < 14 ? 0 : 1;
  if (normalizedHour < 12) return 0;
  if (normalizedHour < 18) return 1;
  return 2;
}

function normalizeReadingMode(value: unknown): ColdEquipmentReadingModeId {
  return value === "twice" || value === "thrice" ? value : "once";
}

/** Resolve equipment row aliases and daily slot keys; fall back to the equipment ID when it is not listed. */
export function pickColdSensorSlotKeys(
  config: unknown,
  equipmentId: string,
  hour: number
): string[] {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return [equipmentId];
  }
  const rows = (config as Record<string, unknown>).equipment;
  if (!Array.isArray(rows)) return [equipmentId];

  const keys: string[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as {
      id?: unknown;
      sourceEquipmentId?: unknown;
      readingMode?: unknown;
    };
    if (typeof row.id !== "string" || row.id.length === 0) continue;
    if (row.id !== equipmentId && row.sourceEquipmentId !== equipmentId) continue;
    const slotCount = getColdEquipmentReadingCount({
      readingMode: normalizeReadingMode(row.readingMode),
    });
    const slotIndex = pickColdSensorSlotIndex(slotCount, hour);
    const slotKey = coldReadingSlotKey(row.id, slotIndex);
    if (!keys.includes(slotKey)) keys.push(slotKey);
  }

  return keys.length > 0 ? keys : [equipmentId];
}
