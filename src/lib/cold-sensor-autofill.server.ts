import { db } from "@/lib/db";
import { getFillMode, type FillMode } from "@/lib/journal-routing";
import { loadOrgJournalOverrides, withOrgJournalOverride } from "@/lib/org-journal-settings";
import { isUvLampEquipment } from "@/lib/uv-lamp";
import {
  COLD_SENSOR_JOURNAL_CODE,
  hasEquipmentConnectedSensor,
  type ConnectedColdSensorSummary,
} from "@/lib/cold-sensor-autofill";

export type ColdSensorAutoFillStatus = {
  templateId: string | null;
  enabled: boolean;
  fillMode: FillMode;
  connectedDevices: ConnectedColdSensorSummary[];
  scopedConnectedDevices: ConnectedColdSensorSummary[];
};

/**
 * Быстрая серверная проверка: переведён ли журнал температур холодильников
 * организации на автозаполнение с датчика (`fillMode === "sensor"`).
 */
export async function isColdSensorAutoFillEnabled(organizationId: string): Promise<boolean> {
  const template = await db.journalTemplate.findUnique({
    where: { code: COLD_SENSOR_JOURNAL_CODE },
    select: { id: true, fillMode: true },
  });
  if (!template) return false;
  const overrides = await loadOrgJournalOverrides(organizationId, [template.id]);
  const resolved = withOrgJournalOverride(template, overrides.get(template.id));
  return getFillMode(resolved) === "sensor";
}

/**
 * Полный статус автозаполнения с датчика для `cold_equipment_control`:
 * включён ли режим и какие датчики подключены к холодильному оборудованию.
 */
export async function getColdSensorAutoFillStatus(
  organizationId: string,
  options?: { buildingId?: string | null; pointScope?: readonly string[] | null }
): Promise<ColdSensorAutoFillStatus> {
  const [template, equipmentRows] = await Promise.all([
    db.journalTemplate.findUnique({
      where: { code: COLD_SENSOR_JOURNAL_CODE },
      select: { id: true, fillMode: true },
    }),
    db.equipment.findMany({
      where: { area: {
        organizationId,
        ...(options?.pointScope?.length ? {
          OR: [{ buildingId: { in: [...options.pointScope] } }, { buildingId: null }],
        } : {}),
      } },
      select: {
        id: true,
        name: true,
        type: true,
        lampLifetimeHours: true,
        lampModel: true,
        tuyaDeviceId: true,
        area: { select: { buildingId: true } },
        sensorMappings: {
          where: { readingType: "temperature" },
          orderBy: { updatedAt: "desc" },
          select: {
            readingType: true,
            lastReadingAt: true,
            lastValue: true,
          },
        },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  let fillMode: FillMode = "per-employee";
  if (template) {
    const overrides = await loadOrgJournalOverrides(organizationId, [template.id]);
    fillMode = getFillMode(withOrgJournalOverride(template, overrides.get(template.id)));
  }

  const connectedDevices: ConnectedColdSensorSummary[] = [];
  for (const item of equipmentRows) {
    if (!hasEquipmentConnectedSensor(item)) continue;
    const tuyaId =
      typeof item.tuyaDeviceId === "string" && item.tuyaDeviceId.trim().length > 0
        ? item.tuyaDeviceId.trim()
        : null;
    const latestMapping = item.sensorMappings[0] ?? null;
    connectedDevices.push({
      equipmentId: item.id,
      name: item.name,
      buildingId: item.area.buildingId ?? null,
      kind: tuyaId ? "tuya" : "external",
      tuyaDeviceId: tuyaId,
      lastReadingAt: latestMapping?.lastReadingAt
        ? latestMapping.lastReadingAt.toISOString()
        : null,
      lastValue: latestMapping?.lastValue ?? null,
    });
  }

  const pointId = options?.buildingId;
  const scopedConnectedDevices =
    pointId === undefined || pointId === null
      ? connectedDevices
      : connectedDevices.filter(
          (dev) => dev.buildingId === pointId || dev.buildingId === null
        );

  return {
    templateId: template?.id ?? null,
    enabled: fillMode === "sensor",
    fillMode,
    connectedDevices,
    scopedConnectedDevices,
  };
}

/**
 * Синхронизирует `EquipmentSensorMapping` для журнала холодильников при
 * привязке или отвязке `tuyaDeviceId` в карточке оборудования.
 */
export async function syncColdEquipmentSensorMapping(args: {
  equipmentId: string;
  name?: string | null;
  type?: string | null;
  tuyaDeviceId: string | null;
  previousTuyaDeviceId?: string | null;
}): Promise<void> {
  if (
    isUvLampEquipment({
      type: args.type ?? "",
      name: args.name ?? undefined,
    })
  ) {
    return;
  }

  const template = await db.journalTemplate.findUnique({
    where: { code: COLD_SENSOR_JOURNAL_CODE },
    select: { id: true },
  });
  if (!template) return;

  const hasTuya = typeof args.tuyaDeviceId === "string" && args.tuyaDeviceId.trim().length > 0;
  if (hasTuya) {
    await db.equipmentSensorMapping.upsert({
      where: {
        equipmentId_templateId_fieldKey: {
          equipmentId: args.equipmentId,
          templateId: template.id,
          fieldKey: "temperature",
        },
      },
      create: {
        equipmentId: args.equipmentId,
        templateId: template.id,
        fieldKey: "temperature",
        readingType: "temperature",
      },
      update: {
        readingType: "temperature",
      },
    });
    return;
  }

  const hadTuya =
    typeof args.previousTuyaDeviceId === "string" &&
    args.previousTuyaDeviceId.trim().length > 0;
  if (hadTuya) {
    await db.equipmentSensorMapping.deleteMany({
      where: {
        equipmentId: args.equipmentId,
        templateId: template.id,
        fieldKey: "temperature",
      },
    });
  }
}
