import { requireRoot } from "@/lib/auth-helpers";
import { cdekConfigured } from "@/lib/cdek.server";
import { db } from "@/lib/db";
import { cdekTrackingUrl } from "@/lib/equipment-ops";
import { readEquipmentSettings, readWebhookState, senderReady } from "@/lib/equipment-settings.server";
import { cdekOrderBlocker, shipmentItems, shipmentTargets } from "@/lib/equipment-shipments.server";
import { stockCounts } from "@/lib/kit-devices.server";
import { platformViewerForSession } from "@/lib/platform-access.server";

import { EquipmentAdmin, type AdminDevice, type AdminRental, type AdminShipment } from "./equipment-admin";

export const dynamic = "force-dynamic";

export const metadata = { title: "Оборудование ВИП" };

/**
 * Оборудование ВИП в панели (2026-12-18): отправки СДЭК (накладная,
 * статус, трек, отмена), реестр устройств (приход по серийникам, кто у
 * кого, привязка датчика к холодильнику), аренда и — владельцу — цены,
 * отправитель СДЭК и вебхук.
 */
export default async function RootEquipmentPage() {
  const session = await requireRoot();
  const owner = session.user.isRoot || (await platformViewerForSession(session)).superadmin;

  const [shipments, devices, rentals, stock, settings, webhook, configured] = await Promise.all([
    db.equipmentShipment.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
    db.kitDevice.findMany({ orderBy: [{ updatedAt: "desc" }], take: 500 }),
    db.equipmentRental.findMany({ where: { status: { in: ["active", "pending", "ending"] } }, orderBy: { createdAt: "desc" }, take: 200 }),
    stockCounts(),
    readEquipmentSettings(),
    owner ? readWebhookState() : Promise.resolve(null),
    cdekConfigured(),
  ]);

  const orgIds = [
    ...new Set([...shipments.map((row) => row.organizationId), ...devices.map((row) => row.organizationId), ...rentals.map((row) => row.organizationId)]),
  ].filter((id): id is string => Boolean(id));
  const equipmentIds = [
    ...new Set([...devices.map((row) => row.equipmentId), ...shipments.flatMap((row) => shipmentTargets(row))]),
  ].filter((id): id is string => Boolean(id));
  const [orgs, equipment] = await Promise.all([
    orgIds.length ? db.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }) : [],
    equipmentIds.length ? db.equipment.findMany({ where: { id: { in: equipmentIds } }, select: { id: true, name: true } }) : [],
  ]);
  const orgName = new Map(orgs.map((row) => [row.id, row.name]));
  const equipmentName = new Map(equipment.map((row) => [row.id, row.name]));

  const adminShipments: AdminShipment[] = shipments.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    organizationName: orgName.get(row.organizationId) ?? row.organizationId,
    createdAt: row.createdAt.toISOString(),
    items: shipmentItems(row),
    targets: shipmentTargets(row).map((id) => equipmentName.get(id) ?? id),
    recipient: `${row.recipientName}, ${row.recipientPhone}`,
    where:
      row.deliveryMode === "pvz"
        ? `${row.city}, ПВЗ ${[row.pointCode, row.pointAddress].filter(Boolean).join(" — ")}`
        : `${row.city}, ${row.address ?? ""} (до двери)`,
    trackNumber: row.trackNumber,
    trackUrl: cdekTrackingUrl(row.trackNumber),
    cdekUuid: row.cdekUuid,
    cdekStatusName: row.cdekStatusName,
    lastError: row.lastError,
    blocker: cdekOrderBlocker(row),
    devices: devices.filter((device) => device.shipmentId === row.id || device.returnShipmentId === row.id).map((device) => device.serial),
  }));

  const adminDevices: AdminDevice[] = devices.map((row) => ({
    id: row.id,
    kind: row.kind,
    serial: row.serial,
    model: row.model,
    status: row.status,
    ownership: row.ownership,
    organizationId: row.organizationId,
    organizationName: row.organizationId ? orgName.get(row.organizationId) ?? row.organizationId : null,
    equipmentId: row.equipmentId,
    equipmentName: row.equipmentId ? equipmentName.get(row.equipmentId) ?? null : null,
    entityId: row.entityId,
    note: row.note,
    returnDueAt: row.returnDueAt?.toISOString() ?? null,
  }));

  const adminRentals: AdminRental[] = rentals.map((row) => ({
    id: row.id,
    organizationName: orgName.get(row.organizationId) ?? row.organizationId,
    kind: row.kind,
    qty: row.qty,
    priceRub: row.priceRub,
    status: row.status,
    paidUntil: row.paidUntil.toISOString(),
  }));

  return (
    <div className="mx-auto max-w-[1200px]">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">Оборудование ВИП</h1>
      <p className="mt-2 max-w-[760px] text-[14px] leading-[1.6] text-[#6f7282]">
        Отправки СДЭК по заказам из кабинета, реестр устройств по серийным номерам, аренда. После оплаты накладная создаётся сама,
        если заданы ключи и отправитель; статусы приходят вебхуком СДЭК и проверяются кроном каждые 30 минут.
      </p>
      <div className="mt-6">
        <EquipmentAdmin
          shipments={adminShipments}
          devices={adminDevices}
          rentals={adminRentals}
          stock={stock}
          settings={owner ? settings : null}
          webhook={webhook}
          cdek={{ configured, senderReady: senderReady(settings.sender), autoCreate: settings.ops.autoCreate }}
        />
      </div>
    </div>
  );
}
