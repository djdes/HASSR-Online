import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { kioskBuildingIds } from "@/lib/kiosk-points";
import { objectPointResponse } from "@/lib/point-objects.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/settings/kiosk — настройки общего планшета.
 *   { idleLockSeconds?: number }   — через сколько бездействия перелок
 *   { revokeDeviceId?: string }    — отвязать планшет
 */
const Schema = z.object({
  idleLockSeconds: z.number().int().min(30).max(3600).optional(),
  revokeDeviceId: z.string().min(1).optional(),
  /// Фото при входе по ПИН (opt-in). Снимается только при согласии сотрудника.
  photoRequired: z.boolean().optional(),
});

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await request.json());
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0]?.message ?? "Bad input" }, { status: 400 });
    }
    throw err;
  }

  // Руководитель точки (аудит точек, 2026-11-01): отвязывает только планшеты
  // своих точек, общие настройки планшетов — офис.
  const pointScoped = isPointScoped(auth.session.user);
  if (pointScoped && (typeof body.idleLockSeconds === "number" || typeof body.photoRequired === "boolean")) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }
  if (body.revokeDeviceId) {
    if (pointScoped) {
      const device = await db.kioskDevice.findFirst({
        where: { id: body.revokeDeviceId, organizationId: orgId, revokedAt: null },
        select: { buildingId: true, buildingIds: true },
      });
      // Планшет нескольких объектов (2026-12-15) — все его объекты в точках руководителя.
      const ids = device ? kioskBuildingIds(device) : [];
      for (const buildingId of device ? (ids.length > 0 ? ids : [null]) : []) {
        const outOfScope = objectPointResponse(auth.session.user, buildingId);
        if (outOfScope) return outOfScope;
      }
    }
    await db.kioskDevice.updateMany({
      where: { id: body.revokeDeviceId, organizationId: orgId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  if (typeof body.idleLockSeconds === "number" || typeof body.photoRequired === "boolean") {
    await db.organization.update({
      where: { id: orgId },
      data: {
        ...(typeof body.idleLockSeconds === "number" ? { kioskIdleLockSeconds: body.idleLockSeconds } : {}),
        ...(typeof body.photoRequired === "boolean" ? { kioskPhotoRequired: body.photoRequired } : {}),
      },
    });
  }

  return NextResponse.json({ ok: true });
}
