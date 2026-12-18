import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { isShipmentStatus } from "@/lib/equipment-ops";
import {
  cancelShipment,
  createCdekOrderForShipment,
  refreshShipment,
  updateShipmentManually,
} from "@/lib/equipment-shipments.server";
import { reserveDevicesForShipment } from "@/lib/kit-devices.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({
  action: z.enum(["cdek", "refresh", "cancel", "update", "reserve"]),
  trackNumber: z.string().trim().max(40).nullable().optional(),
  status: z.string().optional(),
});

/** POST /api/root/equipment/shipments/:id — накладная СДЭК, обновить статус, отменить, ручная правка. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await params;
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  const { action } = parsed.data;
  try {
    if (action === "cdek") {
      const result = await createCdekOrderForShipment(id);
      return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
    }
    if (action === "refresh") {
      const shipment = await refreshShipment(id);
      if (!shipment) return NextResponse.json({ error: "Отправка не найдена" }, { status: 404 });
      return NextResponse.json({ ok: true, status: shipment.status, trackNumber: shipment.trackNumber });
    }
    if (action === "cancel") {
      const result = await cancelShipment(id);
      return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
    }
    if (action === "reserve") {
      return NextResponse.json({ ok: true, reserved: await reserveDevicesForShipment(id) });
    }
    const status = parsed.data.status;
    if (status !== undefined && !isShipmentStatus(status)) return NextResponse.json({ error: "Неизвестный статус" }, { status: 400 });
    const updated = await updateShipmentManually(id, { trackNumber: parsed.data.trackNumber, status });
    if (!updated) return NextResponse.json({ error: "Отправка не найдена" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[root/equipment] shipment action failed", id, action, error);
    return NextResponse.json({ error: "СДЭК недоступен — попробуйте позже" }, { status: 502 });
  }
}
