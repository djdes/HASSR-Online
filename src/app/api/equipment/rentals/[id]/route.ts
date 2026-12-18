import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { requireEquipmentManager } from "@/lib/equipment-client-api.server";
import { endRental } from "@/lib/equipment-rentals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/equipment/rentals/:id — завершить аренду: счета прекращаются, устройства — вернуть. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireEquipmentManager();
  if (!access.ok) return access.response;
  const { id } = await params;
  if (!(await endRental(access.organizationId, id))) return NextResponse.json({ error: "Аренда не найдена" }, { status: 404 });
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: "equipment.rental.end",
    entity: "EquipmentRental",
    entityId: id,
  });
  return NextResponse.json({ ok: true });
}
