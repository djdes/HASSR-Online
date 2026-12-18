import "server-only";

import type { EquipmentShipment, KitDevice } from "@prisma/client";

import { db } from "@/lib/db";
import {
  canNotifyOffline,
  dueReturnReminder,
  isSensorSilent,
  kitPenaltyRub,
  kitReturnDueAt,
  type ParcelDelivery,
} from "@/lib/equipment-ops";
import { readEquipmentSettings } from "@/lib/equipment-settings.server";
import { createShipments, dispatchShipmentsForRequest, shipmentItems, shipmentTargets } from "@/lib/equipment-shipments.server";
import { VIP_KIT_ITEMS, VIP_KIT_TITLES, isVipKitItemId, type VipKitItemId } from "@/lib/vip-kit";

/**
 * Реестр устройств ВИП (2026-12-18): склад, резерв под посылку, «у клиента»,
 * автопривязка датчика к холодильнику по доставке, «датчик молчит» →
 * «Заменить», возврат комплекта после ВИП и штраф за невозврат.
 */

export const COLD_EQUIPMENT_TYPES = ["fridge", "refrigerator", "freezer"] as const;

/** Устройства «у клиента» — их ждём назад по окончании ВИП. */
const HELD_STATUSES = ["reserved", "shipped", "installed", "faulty"];
const RETURNABLE_OWNERSHIP = ["kit", "rental"];

function ownershipFor(kind: string): string {
  if (kind === "rental") return "rental";
  if (kind === "order") return "sold";
  return "kit";
}

/** Остатки на складе по позициям. */
export async function stockCounts(): Promise<Record<VipKitItemId, number>> {
  const rows = await db.kitDevice.groupBy({ by: ["kind"], where: { status: "stock" }, _count: { _all: true } });
  const out = Object.fromEntries(VIP_KIT_ITEMS.map((id) => [id, 0])) as Record<VipKitItemId, number>;
  for (const row of rows) if (isVipKitItemId(row.kind)) out[row.kind] = row._count._all;
  return out;
}

/** Взять устройства со склада под посылку; не хватает — менеджер добавит. */
export async function reserveDevicesForShipment(shipmentId: string): Promise<number> {
  const shipment = await db.equipmentShipment.findUnique({ where: { id: shipmentId } });
  if (!shipment || shipment.kind === "return") return 0;
  const items = shipmentItems(shipment);
  const targets = shipmentTargets(shipment);
  let reserved = 0;
  for (const kind of VIP_KIT_ITEMS) {
    const need = items[kind] ?? 0;
    if (need <= 0) continue;
    const already = await db.kitDevice.findMany({ where: { shipmentId, kind }, select: { id: true, equipmentId: true } });
    const missing = need - already.length;
    if (missing <= 0) continue;
    const stock = await db.kitDevice.findMany({ where: { status: "stock", kind }, orderBy: { createdAt: "asc" }, take: missing });
    const usedTargets = new Set(already.map((device) => device.equipmentId).filter(Boolean));
    const freeTargets = kind === "sensor" ? targets.filter((id) => !usedTargets.has(id)) : [];
    for (const device of stock) {
      const updated = await db.kitDevice.updateMany({
        where: { id: device.id, status: "stock" },
        data: {
          status: "reserved",
          ownership: ownershipFor(shipment.kind),
          organizationId: shipment.organizationId,
          buildingId: shipment.buildingId,
          shipmentId,
          equipmentId: freeTargets.shift() ?? null,
          assignedAt: new Date(),
          returnDueAt: null,
          returnRemindersJson: undefined,
          returnedAt: null,
        },
      });
      reserved += updated.count;
    }
  }
  return reserved;
}

/** Отмена посылки: зарезервированное — обратно на склад. */
/**
 * Отправка отменена. Резерв — обратно на склад; уже отправленное (СДЭК
 * вернул посылку) — «вернули», менеджер проверит и вернёт на склад.
 * Отменённый возврат — устройства снова «у клиента», срок возврата прежний.
 */
export async function releaseDevicesForShipment(shipmentId: string): Promise<void> {
  await db.kitDevice.updateMany({
    where: { shipmentId, status: "reserved" },
    data: { status: "stock", organizationId: null, buildingId: null, shipmentId: null, equipmentId: null, assignedAt: null },
  });
  await db.kitDevice.updateMany({
    where: { shipmentId, status: "shipped" },
    data: { status: "returned", returnedAt: new Date(), organizationId: null, buildingId: null, equipmentId: null, returnDueAt: null },
  });
  await db.kitDevice.updateMany({
    where: { returnShipmentId: shipmentId, status: "returning" },
    data: { status: "installed", returnShipmentId: null },
  });
}

export async function markShipmentDevicesShipped(shipmentId: string): Promise<void> {
  await db.kitDevice.updateMany({ where: { shipmentId, status: "reserved" }, data: { status: "shipped" } });
}

/** Доставлено: устройства у клиента, датчики — к холодильникам; возврат — снять с клиента. */
export async function onShipmentDelivered(shipment: EquipmentShipment): Promise<void> {
  if (shipment.kind === "return") {
    const devices = await db.kitDevice.findMany({ where: { returnShipmentId: shipment.id, status: "returning" } });
    for (const device of devices) await unbindDevice(device);
    await db.kitDevice.updateMany({
      where: { returnShipmentId: shipment.id, status: "returning" },
      data: {
        status: "returned",
        returnedAt: new Date(),
        organizationId: null,
        buildingId: null,
        equipmentId: null,
        returnDueAt: null,
      },
    });
    const { closeRentalsAfterReturn } = await import("@/lib/equipment-rentals.server");
    await closeRentalsAfterReturn(shipment.organizationId).catch(() => undefined);
    return;
  }
  await db.kitDevice.updateMany({
    where: { shipmentId: shipment.id, status: { in: ["reserved", "shipped"] } },
    data: { status: "installed" },
  });
  const sensors = await db.kitDevice.findMany({ where: { shipmentId: shipment.id, kind: "sensor", status: "installed" } });
  for (const device of sensors) await bindDeviceToEquipment(device).catch(() => undefined);
}

type BindResult = { ok: true } | { ok: false; reason: "no_target" | "no_entity" | "no_connection" | "busy" | "not_found" };

/**
 * Привязать датчик реестра к карточке холодильника через Smart Life
 * организации (как «Привязать» в настройках оборудования). Нужны: карточка
 * (`equipmentId`), сущность датчика (`entityId`, её вносит менеджер, когда
 * спаривает датчик перед отправкой) и подключённый Smart Life клиента.
 */
export async function bindDeviceToEquipment(device: KitDevice): Promise<BindResult> {
  if (!device.organizationId || !device.equipmentId) return { ok: false, reason: "no_target" };
  if (!device.entityId) return { ok: false, reason: "no_entity" };
  const equipment = await db.equipment.findFirst({
    where: { id: device.equipmentId, area: { organizationId: device.organizationId } },
    select: { id: true, type: true, tuyaDeviceId: true, smartLifeBinding: { select: { id: true, entityId: true } } },
  });
  if (!equipment || !(COLD_EQUIPMENT_TYPES as readonly string[]).includes(equipment.type)) return { ok: false, reason: "not_found" };
  if (equipment.smartLifeBinding) {
    return equipment.smartLifeBinding.entityId === device.entityId ? { ok: true } : { ok: false, reason: "busy" };
  }
  if (equipment.tuyaDeviceId) return { ok: false, reason: "busy" };
  const connection = await db.smartLifeConnection.findFirst({
    where: { organizationId: device.organizationId, status: "connected" },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  if (!connection) return { ok: false, reason: "no_connection" };
  await db.$transaction(async (tx) => {
    const template = await tx.journalTemplate.findUniqueOrThrow({ where: { code: "cold_equipment_control" }, select: { id: true } });
    const key = { equipmentId: equipment.id, templateId: template.id, fieldKey: "temperature" };
    const existing = await tx.equipmentSensorMapping.findUnique({ where: { equipmentId_templateId_fieldKey: key } });
    const mapping = existing ?? (await tx.equipmentSensorMapping.create({ data: { ...key, readingType: "temperature" } }));
    await tx.smartLifeSensorBinding.create({
      data: { connectionId: connection.id, equipmentId: equipment.id, entityId: device.entityId!, sensorMappingId: existing ? null : mapping.id },
    });
  });
  return { ok: true };
}

/** Снять привязку датчика, который уезжает от клиента. */
async function unbindDevice(device: KitDevice): Promise<void> {
  if (device.kind !== "sensor" || !device.equipmentId || !device.entityId) return;
  await db.smartLifeSensorBinding.deleteMany({ where: { equipmentId: device.equipmentId, entityId: device.entityId } }).catch(() => undefined);
}

export type FridgeWithoutSensor = { id: string; name: string; buildingId: string | null; buildingName: string | null };

/** Холодильники и морозильники без датчика температуры. */
export async function fridgesWithoutSensor(organizationId: string): Promise<FridgeWithoutSensor[]> {
  const rows = await db.equipment.findMany({
    where: {
      area: { organizationId },
      type: { in: [...COLD_EQUIPMENT_TYPES] },
      smartLifeBinding: null,
      tuyaDeviceId: null,
      sensorMappings: { none: { readingType: "temperature" } },
    },
    select: { id: true, name: true, area: { select: { buildingId: true, building: { select: { name: true } } } } },
    orderBy: { name: "asc" },
    take: 200,
  });
  // Датчик из реестра уже едет к этому холодильнику — не предлагаем второй.
  const pending = await db.kitDevice.findMany({
    where: { organizationId, kind: "sensor", equipmentId: { in: rows.map((row) => row.id) }, status: { in: ["reserved", "shipped", "installed"] } },
    select: { equipmentId: true },
  });
  const busy = new Set(pending.map((device) => device.equipmentId));
  return rows
    .filter((row) => !busy.has(row.id))
    .map((row) => ({ id: row.id, name: row.name, buildingId: row.area.buildingId, buildingName: row.area.building?.name ?? null }));
}

export type ClientDevice = {
  id: string;
  kind: string;
  serial: string;
  status: string;
  ownership: string;
  equipmentName: string | null;
  online: boolean | null;
  lastReadingAt: string | null;
  returnDueAt: string | null;
};

/** «Мои устройства» на странице «Оборудование». */
export async function listClientDevices(organizationId: string): Promise<ClientDevice[]> {
  const devices = await db.kitDevice.findMany({
    where: { organizationId, status: { in: ["shipped", "installed", "faulty", "returning"] } },
    orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
  const equipmentIds = devices.map((device) => device.equipmentId).filter((id): id is string => Boolean(id));
  const equipment = equipmentIds.length
    ? await db.equipment.findMany({
        where: { id: { in: equipmentIds }, area: { organizationId } },
        select: { id: true, name: true, smartLifeBinding: { select: { lastReadingAt: true, createdAt: true } } },
      })
    : [];
  const byId = new Map(equipment.map((row) => [row.id, row]));
  const now = new Date();
  return devices.map((device) => {
    const card = device.equipmentId ? byId.get(device.equipmentId) : undefined;
    const binding = card?.smartLifeBinding ?? null;
    return {
      id: device.id,
      kind: device.kind,
      serial: device.serial,
      status: device.status,
      ownership: device.ownership,
      equipmentName: card?.name ?? null,
      online:
        device.kind === "sensor" && device.status === "installed" && binding
          ? !isSensorSilent(binding.lastReadingAt, now, binding.createdAt)
          : null,
      lastReadingAt: binding?.lastReadingAt?.toISOString() ?? null,
      returnDueAt: device.returnDueAt?.toISOString() ?? null,
    };
  });
}

/**
 * «Заменить»: неисправное устройство — новое уезжает бесплатно, старое
 * клиент сдаёт в тот же пункт СДЭК по обратной накладной.
 */
export async function requestReplacement(args: {
  organizationId: string;
  deviceId: string;
  userId: string;
  userEmail: string | null;
  contactName: string;
  contactPhone: string;
  delivery: ParcelDelivery;
  reason: string;
  request?: Request;
}): Promise<{ ok: true; requestId: string } | { ok: false; error: string }> {
  const device = await db.kitDevice.findFirst({
    where: { id: args.deviceId, organizationId: args.organizationId, status: { in: ["installed", "faulty", "shipped"] } },
  });
  if (!device) return { ok: false, error: "Устройство не найдено" };
  if (device.ownership === "sold") return { ok: false, error: "Купленное устройство меняем по гарантии — напишите в поддержку" };
  const kind = isVipKitItemId(device.kind) ? device.kind : null;
  if (!kind) return { ok: false, error: "Устройство не найдено" };
  if (device.returnDueAt) return { ok: false, error: "Это устройство нужно вернуть — замена не нужна" };
  const { vipEquipmentStatus } = await import("@/lib/vip-equipment.server");
  if ((await vipEquipmentStatus(args.organizationId)) !== true) return { ok: false, error: "Замена устройств — в тарифе «ВИП»" };
  // Сначала «забираем» устройство: повторное нажатие не отправит вторую замену.
  const claimed = await db.kitDevice.updateMany({
    where: { id: device.id, organizationId: args.organizationId, status: { in: ["installed", "faulty", "shipped"] } },
    data: { status: "returning" },
  });
  if (claimed.count === 0) return { ok: false, error: "Замена уже оформлена" };
  const organization = await db.organization.findUnique({ where: { id: args.organizationId }, select: { name: true } });
  const { createServiceRequest } = await import("@/lib/services/requests");
  const created = await createServiceRequest({
    request: args.request,
    service: {
      key: "vip-replacement",
      title: `Замена: ${VIP_KIT_TITLES[kind]} ${device.serial}`,
      summary: args.reason,
      description: "Замена неисправного устройства ВИП, бесплатно.",
      priceRub: null,
      priceFrom: false,
      unit: null,
      category: "setup",
      active: true,
      sort: 0,
    },
    organizationId: args.organizationId,
    organizationName: organization?.name ?? null,
    userId: args.userId,
    userEmail: args.userEmail,
    contactName: args.contactName,
    contactPhone: args.contactPhone,
    contactEmail: args.userEmail,
    comment: `Причина: ${args.reason || "не указана"}\nСерийный номер: ${device.serial}`,
    source: "app",
    payFromBalance: false,
    canSpend: false,
  });
  await db.serviceRequest.update({ where: { id: created.id }, data: { status: "in_progress" } });
  const parcel = {
    buildingId: device.buildingId,
    items: { [kind]: 1 },
    delivery: args.delivery,
    sensorTargets: device.equipmentId ? [device.equipmentId] : [],
  };
  await createShipments({
    organizationId: args.organizationId,
    serviceRequestId: created.id,
    kind: "replacement",
    parcels: [parcel],
    recipientName: args.contactName,
    recipientPhone: args.contactPhone,
    status: "paid",
  });
  const [returnId] = await createShipments({
    organizationId: args.organizationId,
    serviceRequestId: created.id,
    kind: "return",
    parcels: [{ ...parcel, sensorTargets: [] }],
    recipientName: args.contactName,
    recipientPhone: args.contactPhone,
    status: "paid",
  });
  await unbindDevice(device);
  await db.kitDevice.update({
    where: { id: device.id },
    data: { returnShipmentId: returnId, note: [device.note, `Замена: ${args.reason}`].filter(Boolean).join("\n").slice(0, 2000) },
  });
  await dispatchShipmentsForRequest(created.id);
  return { ok: true, requestId: created.id };
}

/** Возврат комплекта (после ВИП или конца аренды): одна обратная посылка. */
export async function createKitReturn(args: {
  organizationId: string;
  contactName: string;
  contactPhone: string;
  delivery: ParcelDelivery;
}): Promise<{ ok: true; shipmentId: string } | { ok: false; error: string }> {
  if (args.delivery.mode !== "pvz" || (!args.delivery.pointCode && !args.delivery.pointAddress)) {
    return { ok: false, error: "Выберите пункт СДЭК, куда сдадите посылку" };
  }
  const devices = await db.kitDevice.findMany({
    where: { organizationId: args.organizationId, ownership: { in: RETURNABLE_OWNERSHIP }, returnDueAt: { not: null }, status: { in: HELD_STATUSES } },
  });
  if (devices.length === 0) return { ok: false, error: "Возвращать нечего" };
  const items: Partial<Record<VipKitItemId, number>> = {};
  for (const device of devices) if (isVipKitItemId(device.kind)) items[device.kind] = (items[device.kind] ?? 0) + 1;
  const [shipmentId] = await createShipments({
    organizationId: args.organizationId,
    serviceRequestId: null,
    kind: "return",
    parcels: [{ buildingId: null, items, delivery: args.delivery, sensorTargets: [] }],
    recipientName: args.contactName,
    recipientPhone: args.contactPhone,
    status: "paid",
  });
  // Забираем устройства условно: двойное нажатие не создаст вторую посылку.
  const claimed = await db.kitDevice.updateMany({
    where: { id: { in: devices.map((device) => device.id) }, status: { in: HELD_STATUSES } },
    data: { status: "returning", returnShipmentId: shipmentId },
  });
  if (claimed.count === 0) {
    await db.equipmentShipment.update({ where: { id: shipmentId }, data: { status: "cancelled" } });
    return { ok: false, error: "Возврат уже оформлен" };
  }
  if (claimed.count !== devices.length) {
    const mine = await db.kitDevice.findMany({ where: { returnShipmentId: shipmentId }, select: { kind: true } });
    const actual: Partial<Record<VipKitItemId, number>> = {};
    for (const device of mine) if (isVipKitItemId(device.kind)) actual[device.kind] = (actual[device.kind] ?? 0) + 1;
    await db.equipmentShipment.update({ where: { id: shipmentId }, data: { itemsJson: actual } });
  }
  const { createCdekOrderForShipment } = await import("@/lib/equipment-shipments.server");
  const { cdekConfigured } = await import("@/lib/cdek.server");
  if (await cdekConfigured()) await createCdekOrderForShipment(shipmentId).catch(() => undefined);
  return { ok: true, shipmentId };
}

const FIRST_NOTICE = 99;

function sentReminders(device: Pick<KitDevice, "returnRemindersJson">): number[] {
  return Array.isArray(device.returnRemindersJson) ? device.returnRemindersJson.filter((value): value is number => typeof value === "number") : [];
}

function fmtDate(date: Date): string {
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Возврат уже едет (сдан в СДЭК) — не напоминаем и не штрафуем. */
const RETURN_MOVING = ["in_transit", "ready", "delivered"];

/**
 * Какие устройства организации надо вернуть сейчас: комплект — если нет
 * ВИП; арендованные — сверх количества в действующей аренде (по позиции,
 * старые — «покрыты» первыми). `returning` считаем «на руках», пока
 * обратная посылка не сдана в СДЭК.
 */
function devicesToReturn(
  devices: KitDevice[],
  vip: boolean,
  rentedQty: Partial<Record<string, number>>,
  movingReturns: ReadonlySet<string>,
): { due: KitDevice[]; covered: KitDevice[] } {
  const due: KitDevice[] = [];
  const covered: KitDevice[] = [];
  const onHand = devices.filter((device) => !(device.status === "returning" && device.returnShipmentId && movingReturns.has(device.returnShipmentId)));
  for (const device of onHand.filter((row) => row.ownership === "kit")) (vip ? covered : due).push(device);
  const rental = onHand
    .filter((row) => row.ownership === "rental")
    .sort((a, b) => (a.assignedAt?.getTime() ?? 0) - (b.assignedAt?.getTime() ?? 0));
  const left: Record<string, number> = { ...(rentedQty as Record<string, number>) };
  for (const device of rental) {
    // Замена уже в пути: старое устройство в `returning` аренду не «занимает».
    if (device.status !== "returning" && (left[device.kind] ?? 0) > 0) {
      left[device.kind] -= 1;
      covered.push(device);
    } else {
      due.push(device);
    }
  }
  return { due, covered };
}

/**
 * Крон: устройства, которые пора вернуть (комплект после ВИП, аренда сверх
 * действующей). Срок — у каждого устройства свой; первое письмо, потом
 * напоминания за 10/5/1 день и в день срока; через сутки после срока —
 * счёт на штраф ×3, но только если первое письмо ушло (иначе срок
 * сдвигаем — штрафа без предупреждения не бывает). ВИП продлили или
 * аренда покрывает устройство — срок снимаем. Сбой проверки ВИП —
 * организацию пропускаем.
 */
export async function processKitReturns(now = new Date()): Promise<{ due: number; reminded: number; penalized: number; cleared: number }> {
  const result = { due: 0, reminded: 0, penalized: 0, cleared: 0 };
  const held = await db.kitDevice.findMany({
    where: { organizationId: { not: null }, ownership: { in: RETURNABLE_OWNERSHIP }, status: { in: [...HELD_STATUSES, "returning"] } },
    select: { organizationId: true },
    distinct: ["organizationId"],
  });
  if (held.length === 0) return result;
  const { vipEquipmentStatus } = await import("@/lib/vip-equipment.server");
  const settings = await readEquipmentSettings();
  for (const { organizationId } of held) {
    if (!organizationId) continue;
    try {
      const vip = await vipEquipmentStatus(organizationId);
      if (vip === null) continue;
      if (!vip) {
        const { endRentalsForOrganization } = await import("@/lib/equipment-rentals.server");
        await endRentalsForOrganization(organizationId, now);
      }
      const [devices, rentals] = await Promise.all([
        db.kitDevice.findMany({
          where: { organizationId, ownership: { in: RETURNABLE_OWNERSHIP }, status: { in: [...HELD_STATUSES, "returning"] } },
        }),
        db.equipmentRental.findMany({ where: { organizationId, status: { in: ["active", "pending"] } }, select: { kind: true, qty: true } }),
      ]);
      const returnIds = [...new Set(devices.map((device) => device.returnShipmentId).filter((id): id is string => Boolean(id)))];
      const moving = returnIds.length
        ? await db.equipmentShipment.findMany({ where: { id: { in: returnIds }, status: { in: RETURN_MOVING } }, select: { id: true } })
        : [];
      const rentedQty: Partial<Record<string, number>> = {};
      for (const rental of rentals) rentedQty[rental.kind] = (rentedQty[rental.kind] ?? 0) + rental.qty;
      const { due, covered } = devicesToReturn(devices, vip, rentedQty, new Set(moving.map((row) => row.id)));

      const clear = covered.filter((device) => device.returnDueAt);
      if (clear.length > 0) {
        await db.kitDevice.updateMany({ where: { id: { in: clear.map((device) => device.id) } }, data: { returnDueAt: null, returnRemindersJson: [] } });
        result.cleared += clear.length;
      }
      if (due.length === 0) continue;

      const fresh = due.filter((device) => !device.returnDueAt);
      if (fresh.length > 0) {
        const account = vip ? null : await db.organization.findUnique({ where: { id: organizationId }, select: { subscriptionEnd: true } });
        const dueAt = kitReturnDueAt(account?.subscriptionEnd ?? null, now);
        await db.kitDevice.updateMany({ where: { id: { in: fresh.map((device) => device.id) } }, data: { returnDueAt: dueAt, returnRemindersJson: [] } });
        for (const device of fresh) {
          device.returnDueAt = dueAt;
          device.returnRemindersJson = [];
        }
        result.due += fresh.length;
      }

      const overdue = due.filter((device) => now.getTime() > device.returnDueAt!.getTime() + DAY_MS);
      // Просрочено, но первого письма не было (сбой, данные задним числом) — новый срок вместо штрафа.
      const unwarned = overdue.filter((device) => !sentReminders(device).includes(FIRST_NOTICE));
      if (unwarned.length > 0) {
        const dueAt = kitReturnDueAt(null, now);
        await db.kitDevice.updateMany({ where: { id: { in: unwarned.map((device) => device.id) } }, data: { returnDueAt: dueAt, returnRemindersJson: [] } });
        for (const device of unwarned) {
          device.returnDueAt = dueAt;
          device.returnRemindersJson = [];
        }
      }
      const penalizable = overdue.filter((device) => !unwarned.includes(device));
      if (penalizable.length > 0 && settings.ops.autoPenalty && (await penalize(organizationId, penalizable, now))) result.penalized += 1;

      const pending = due.filter((device) => !penalizable.includes(device));
      const needFirst = pending.filter((device) => !sentReminders(device).includes(FIRST_NOTICE));
      if (needFirst.length > 0) {
        if (!(await notifyReturn(organizationId, needFirst, minDue(needFirst), vip ? "rental" : "vip"))) continue;
        for (const device of needFirst) {
          await db.kitDevice.update({ where: { id: device.id }, data: { returnRemindersJson: [...sentReminders(device), FIRST_NOTICE] } });
        }
        result.reminded += 1;
        continue;
      }
      const marks = pending
        .map((device) => ({ device, mark: dueReturnReminder(device.returnDueAt!, now, sentReminders(device)) }))
        .filter((entry): entry is { device: KitDevice; mark: number } => entry.mark !== null);
      if (marks.length === 0) continue;
      if (!(await notifyReturn(organizationId, marks.map((entry) => entry.device), minDue(marks.map((entry) => entry.device)), "reminder"))) continue;
      for (const { device, mark } of marks) {
        await db.kitDevice.update({ where: { id: device.id }, data: { returnRemindersJson: [...sentReminders(device), mark] } });
      }
      result.reminded += 1;
    } catch (error) {
      console.error("[equipment] kit return failed", organizationId, error);
    }
  }
  return result;
}

function minDue(devices: KitDevice[]): Date {
  return devices.reduce((min, device) => (device.returnDueAt! < min ? device.returnDueAt! : min), devices[0].returnDueAt!);
}

/** true — письмо или Telegram реально ушли (без этого штрафа не будет). */
async function notifyReturn(organizationId: string, devices: KitDevice[], dueAt: Date, reason: "vip" | "rental" | "reminder"): Promise<boolean> {
  const list = devices.map((device) => `${VIP_KIT_TITLES[device.kind as VipKitItemId] ?? device.kind} ${device.serial}`).join(", ");
  const title =
    reason === "vip"
      ? "Тариф «ВИП» закончился — верните оборудование"
      : reason === "rental"
        ? "Аренда закончилась — верните оборудование"
        : `Напоминание: верните оборудование до ${fmtDate(dueAt)}`;
  const text = [
    title,
    `Устройства: ${list}`,
    `Срок возврата: ${fmtDate(dueAt)}. Оформите возврат в разделе «Оборудование» — сдадите посылку в любой пункт СДЭК, доставка за наш счёт.`,
    reason === "rental" ? "Не хотите возвращать — оформите аренду снова в разделе «Оборудование»." : "Если продлите ВИП, комплект возвращать не нужно.",
    `После срока по договору выставляется штраф — трёхкратная стоимость устройства.`,
  ];
  const { sendOwnerNotice } = await import("@/lib/billing.server");
  const sent = await sendOwnerNotice({
    organizationId,
    kind: "equipment-return",
    telegramText: text.join("\n"),
    email: { subject: `${title} — WeSetup`, title, html: `<p>${text.slice(1).join("<br>")}</p>` },
    buttonLabel: "Оформить возврат",
    buttonHref: "/settings/vip-equipment#return",
  }).catch(() => ({ telegram: false, email: false }));
  return sent.telegram || sent.email;
}

async function penalize(organizationId: string, devices: KitDevice[], now: Date): Promise<boolean> {
  const missing = devices;
  if (missing.length === 0) return false;
  const amount = kitPenaltyRub(missing.map((device) => device.kind));
  if (amount <= 0) return false;
  const { ownerContact } = await import("@/lib/billing.server");
  const owner = await ownerContact(organizationId);
  const { createServiceInvoiceOrder } = await import("@/lib/invoices/service");
  const serials = missing.map((device) => device.serial).join(", ");
  const result = await createServiceInvoiceOrder({
    organizationId,
    userId: null,
    email: owner?.email ?? "",
    line: { title: `Штраф за невозврат оборудования ВИП (${serials})`, qty: 1, unit: "усл. ед.", priceRub: amount, discountPercent: 0 },
    useBalance: false,
  });
  if (!result.ok) {
    console.error("[equipment] penalty invoice failed", organizationId, result.error);
    return false;
  }
  await db.kitDevice.updateMany({
    where: { id: { in: missing.map((device) => device.id) } },
    data: { status: "lost", note: `Штраф: заказ №${result.order.id}, ${now.toISOString().slice(0, 10)}` },
  });
  const { sendOwnerNotice } = await import("@/lib/billing.server");
  const title = "Выставлен счёт за невозвращённое оборудование";
  const text = [title, `Устройства: ${serials}`, `Сумма: ${amount.toLocaleString("ru-RU")} ₽ (стоимость × 3 по договору).`];
  await sendOwnerNotice({
    organizationId,
    kind: "equipment-penalty",
    telegramText: text.join("\n"),
    email: { subject: `${title} — WeSetup`, title, html: `<p>${text.slice(1).join("<br>")}</p>` },
    buttonLabel: "Открыть заказы",
    buttonHref: "/settings/orders",
  }).catch(() => undefined);
  return true;
}

/** Крон: датчик комплекта молчит дольше 3 часов — предупредить владельца (раз в сутки). */
export async function checkSensorHealth(now = new Date()): Promise<{ silent: number; notified: number }> {
  const devices = await db.kitDevice.findMany({
    where: { kind: "sensor", status: "installed", organizationId: { not: null }, equipmentId: { not: null } },
    take: 2000,
  });
  if (devices.length === 0) return { silent: 0, notified: 0 };
  const equipment = await db.equipment.findMany({
    where: { id: { in: devices.map((device) => device.equipmentId!) } },
    select: { id: true, name: true, smartLifeBinding: { select: { lastReadingAt: true, createdAt: true } } },
  });
  const byId = new Map(equipment.map((row) => [row.id, row]));
  let silent = 0;
  let notified = 0;
  for (const device of devices) {
    const card = byId.get(device.equipmentId!);
    const binding = card?.smartLifeBinding;
    if (!card || !binding) continue;
    if (!isSensorSilent(binding.lastReadingAt, now, binding.createdAt)) continue;
    silent += 1;
    if (!canNotifyOffline(device.offlineNotifiedAt, now)) continue;
    const since = binding.lastReadingAt ?? binding.createdAt;
    const title = `Датчик «${card.name}» не присылает температуру`;
    const text = [
      title,
      `Последнее показание: ${since.toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`,
      "Проверьте, что датчик в сети и рядом есть Wi-Fi. Не помогло — нажмите «Заменить» в разделе «Оборудование», пришлём новый бесплатно.",
    ];
    const { sendOwnerNotice } = await import("@/lib/billing.server");
    await sendOwnerNotice({
      organizationId: device.organizationId!,
      kind: "equipment-sensor-silent",
      telegramText: text.join("\n"),
      email: { subject: `${title} — WeSetup`, title, html: `<p>${text.slice(1).join("<br>")}</p>` },
      buttonLabel: "Открыть «Оборудование»",
      buttonHref: "/settings/vip-equipment#devices",
    }).catch(() => undefined);
    await db.kitDevice.update({ where: { id: device.id }, data: { offlineNotifiedAt: now } });
    notified += 1;
  }
  return { silent, notified };
}
