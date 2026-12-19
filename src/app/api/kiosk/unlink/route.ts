import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/client-ip";
import { recordAuditLog } from "@/lib/audit-log";
import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";
import { UNLINK_NOT_ALLOWED, canUnlinkKioskFromTablet } from "@/lib/kiosk-inspection";
import { resolveKioskContext } from "@/lib/kiosk-context";
import { resolveQrFillActor } from "@/lib/qr-fill-actor";
import { qrFillRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/kiosk/unlink — «Отвязать планшет» на самом планшете (владелец,
 * 2026-12-15). Руководитель или заведующая подтверждает своим ПИН; планшет
 * отзывается (как «Отвязать» в «Настройки → Общий планшет»), кука устройства
 * стирается — приложение открывает вход: по почте с выбором организации и
 * объектов или по новому QR.
 */
const Schema = z.object({
  userId: z.string().min(1),
  pin: z.string().min(1).max(12),
});

export async function POST(request: Request) {
  const ctx = await resolveKioskContext();
  if (!ctx) {
    return NextResponse.json({ error: "Планшет не привязан" }, { status: 401 });
  }
  if (!qrFillRateLimiter.consume(`kiosk:${ctx.device.id}:${clientIp(request) ?? "unknown"}`)) {
    return NextResponse.json({ error: "Слишком много попыток. Подождите минуту." }, { status: 429 });
  }
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  }
  const body = parsed.data;

  const user = await db.user.findFirst({
    where: { id: body.userId, organizationId: ctx.device.organizationId },
    select: { id: true, name: true, role: true, isRoot: true, canManageSettings: true, permissionPreset: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }
  // Право — до ПИН: повару незачем тратить попытки.
  if (!canUnlinkKioskFromTablet(user)) {
    return NextResponse.json({ error: UNLINK_NOT_ALLOWED }, { status: 403 });
  }
  const actor = await resolveQrFillActor({
    mode: "pin",
    organizationId: ctx.device.organizationId,
    employeeId: body.userId,
    pin: body.pin,
  });
  if (!actor.ok) {
    return NextResponse.json({ error: actor.error }, { status: actor.status });
  }

  await db.kioskDevice.updateMany({
    where: { id: ctx.device.id, organizationId: ctx.device.organizationId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await recordAuditLog({
    request,
    session: { user: { id: user.id, name: user.name } },
    organizationId: ctx.device.organizationId,
    action: "kiosk.unlink",
    entity: "KioskDevice",
    entityId: ctx.device.id,
    details: { label: ctx.device.label, buildingIds: ctx.device.buildingIds },
  });

  const response = NextResponse.json({ ok: true });
  response.cookies.set(KIOSK_DEVICE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}
