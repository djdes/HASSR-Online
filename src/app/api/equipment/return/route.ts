import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { ContactSchema, DeliverySchema, requireEquipmentManager, toDelivery } from "@/lib/equipment-client-api.server";
import { createKitReturn } from "@/lib/kit-devices.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({ ...ContactSchema, delivery: DeliverySchema });

/** POST /api/equipment/return — оформить возврат комплекта ВИП / арендованных устройств через СДЭК. */
export async function POST(request: Request) {
  const access = await requireEquipmentManager();
  if (!access.ok) return access.response;
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const result = await createKitReturn({
    organizationId: access.organizationId,
    contactName: parsed.data.contactName,
    contactPhone: parsed.data.contactPhone,
    delivery: toDelivery(parsed.data.delivery),
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: "equipment.return",
    entity: "EquipmentShipment",
    entityId: result.shipmentId,
  });
  return NextResponse.json({ ok: true, shipmentId: result.shipmentId });
}
