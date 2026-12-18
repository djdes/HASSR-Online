import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { ContactSchema, DeliverySchema, requireEquipmentManager, toDelivery } from "@/lib/equipment-client-api.server";
import { requestReplacement } from "@/lib/kit-devices.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({ ...ContactSchema, delivery: DeliverySchema, reason: z.string().trim().max(500).optional().or(z.literal("")) });

/** POST /api/equipment/devices/:id/replace — бесплатная замена неисправного устройства ВИП. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireEquipmentManager();
  if (!access.ok) return access.response;
  const { id } = await params;
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const delivery = toDelivery(parsed.data.delivery);
  if (delivery.mode === "pvz" && !delivery.pointCode && !delivery.pointAddress) {
    return NextResponse.json({ error: "Выберите пункт выдачи СДЭК" }, { status: 400 });
  }
  if (delivery.mode === "door" && !delivery.address) return NextResponse.json({ error: "Укажите адрес доставки" }, { status: 400 });
  const result = await requestReplacement({
    organizationId: access.organizationId,
    deviceId: id,
    userId: access.session.user.id,
    userEmail: access.session.user.email ?? null,
    contactName: parsed.data.contactName,
    contactPhone: parsed.data.contactPhone,
    delivery,
    reason: parsed.data.reason ?? "",
    request,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: "equipment.replace",
    entity: "KitDevice",
    entityId: id,
    details: { requestId: result.requestId },
  });
  return NextResponse.json({ ok: true, requestId: result.requestId });
}
