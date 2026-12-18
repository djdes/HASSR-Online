import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { bindDeviceToEquipment } from "@/lib/kit-devices.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES = ["stock", "reserved", "shipped", "installed", "returning", "returned", "faulty", "lost", "written_off"] as const;

const Schema = z.object({
  action: z.enum(["update", "bind"]).default("update"),
  status: z.enum(STATUSES).optional(),
  ownership: z.enum(["kit", "rental", "sold"]).optional(),
  organizationId: z.string().trim().max(64).nullable().optional(),
  equipmentId: z.string().trim().max(64).nullable().optional(),
  entityId: z.string().trim().max(200).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
});

const BIND_ERRORS: Record<string, string> = {
  no_target: "Укажите организацию и карточку холодильника",
  no_entity: "Укажите сущность датчика Smart Life (sensor.…)",
  no_connection: "У клиента не подключён Smart Life — подключите в его настройках оборудования",
  busy: "К этому холодильнику уже привязан другой датчик",
  not_found: "Карточка холодильника не найдена у этой организации",
};

/** PATCH /api/root/equipment/devices/:id — правка устройства реестра или привязка датчика к холодильнику. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await params;
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  const device = await db.kitDevice.findUnique({ where: { id } });
  if (!device) return NextResponse.json({ error: "Устройство не найдено" }, { status: 404 });
  const { action, ...patch } = parsed.data;
  const data: Record<string, unknown> = {};
  for (const key of ["status", "ownership", "organizationId", "equipmentId", "entityId", "note"] as const) {
    if (patch[key] !== undefined) data[key] = patch[key] === "" ? null : patch[key];
  }
  if (data.organizationId) {
    // Организация — по id или ИНН (так удобнее вводить в панели).
    const key = String(data.organizationId);
    const org =
      (await db.organization.findUnique({ where: { id: key }, select: { id: true } })) ??
      (/^\d{10}(\d{2})?$/.test(key) ? await db.organization.findFirst({ where: { inn: key }, select: { id: true } }) : null);
    if (!org) return NextResponse.json({ error: "Организация не найдена (id или ИНН)" }, { status: 400 });
    data.organizationId = org.id;
    if (!device.assignedAt) data.assignedAt = new Date();
    if (device.status === "stock" && !data.status) data.status = "installed";
  }
  if (data.status === "stock") Object.assign(data, { organizationId: null, buildingId: null, shipmentId: null, equipmentId: null, returnDueAt: null });
  // Сменили клиента или вернули «у клиента» (нашлось, починили) — старый срок
  // возврата и напоминания не наследуются: иначе крон сразу выставит штраф.
  const orgChanged = data.organizationId !== undefined && data.organizationId !== device.organizationId;
  const backToHeld =
    typeof data.status === "string" && ["reserved", "shipped", "installed", "faulty"].includes(data.status) && data.status !== device.status;
  if (orgChanged || backToHeld) Object.assign(data, { returnDueAt: null, returnRemindersJson: [], returnShipmentId: null });
  if (data.status === "returned") data.returnedAt = new Date();
  const updated = Object.keys(data).length > 0 ? await db.kitDevice.update({ where: { id }, data }) : device;
  if (action === "bind") {
    const result = await bindDeviceToEquipment(updated);
    if (!result.ok) return NextResponse.json({ error: BIND_ERRORS[result.reason] }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
