import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/client-ip";
import { recordAuditLog } from "@/lib/audit-log";
import { createInspectorQrToken, inspectorQrSvg, inspectorQrUrl } from "@/lib/inspector-qr-service";
import { deriveInspectorQrToken } from "@/lib/inspector-qr";
import { INSPECTION_NOT_ALLOWED, KIOSK_INSPECTION_TTL, canOpenInspectionFromKiosk, kioskInspectionLabel } from "@/lib/kiosk-inspection";
import { resolveKioskContext } from "@/lib/kiosk-context";
import { kioskInspectionBuilding } from "@/lib/kiosk-points";
import { resolveQrFillActor } from "@/lib/qr-fill-actor";
import { qrFillRateLimiter } from "@/lib/rate-limit";
import { QR_POINT_DENIED, employeeWorksAtQrPoint, loadQrPointScope } from "@/lib/qr-point-roster";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/kiosk/inspection — «Пришла проверка» на общем планшете.
 *
 * Руководитель или заведующая (галка «Может менять настройки») подтверждает
 * своим ПИН — и планшет показывает экран проверки: QR для проверяющего,
 * журнал посещений и архив журналов (2026-12-15, «как на сайте»). Доступ —
 * только к объекту этого планшета (у планшета нескольких объектов — к
 * выбранному, у планшета без объектов — к организации), на сутки: планшет на
 * кухне не должен раздавать журналы всех объектов. Ссылка создаётся та же,
 * что «QR для проверяющих» в настройках, и видна там в списке — её можно
 * отозвать.
 */
const Schema = z.object({
  userId: z.string().min(1),
  pin: z.string().min(1).max(12),
  /** Объект проверки у планшета нескольких объектов. */
  buildingId: z.string().min(1).nullish(),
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

  const target = kioskInspectionBuilding(ctx.device.buildingIds, body.buildingId);
  if (!target.ok) {
    return NextResponse.json({ error: "Выберите объект проверки" }, { status: 400 });
  }
  const buildingId = target.buildingId;

  const pointScope = await loadQrPointScope(ctx.device.organizationId, buildingId);
  if (!(await employeeWorksAtQrPoint(pointScope, body.userId))) {
    return NextResponse.json({ error: QR_POINT_DENIED }, { status: 403 });
  }

  const user = await db.user.findFirst({
    where: { id: body.userId, organizationId: ctx.device.organizationId },
    select: { id: true, name: true, role: true, isRoot: true, canManageSettings: true, permissionPreset: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }
  // Право — до ПИН: повару незачем тратить попытки.
  if (!canOpenInspectionFromKiosk(user)) {
    return NextResponse.json({ error: INSPECTION_NOT_ALLOWED }, { status: 403 });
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

  const created = await createInspectorQrToken({
    organizationId: ctx.device.organizationId,
    createdById: user.id,
    ttl: KIOSK_INSPECTION_TTL,
    label: kioskInspectionLabel(ctx.device.label),
    buildingId,
  });
  await recordAuditLog({
    request,
    session: { user: { id: user.id, name: user.name } },
    organizationId: ctx.device.organizationId,
    action: "kiosk.inspection.open",
    entity: "InspectorToken",
    entityId: created.id,
    details: { deviceId: ctx.device.id, buildingId },
  });
  await db.kioskDevice.update({ where: { id: ctx.device.id }, data: { lastSeenAt: new Date() } });

  const url = inspectorQrUrl(created.id);
  const building = buildingId
    ? await db.building.findFirst({ where: { id: buildingId, organizationId: ctx.device.organizationId }, select: { name: true } })
    : null;
  return NextResponse.json({
    ok: true,
    // Путь портала — «Открыть на планшете»; полный адрес — в QR (публичный домен).
    url: new URL(url).pathname,
    token: deriveInspectorQrToken(created.id),
    qrSvg: await inspectorQrSvg(url),
    expiresAt: created.expiresAt.toISOString(),
    objectName: building?.name ?? null,
    openedBy: user.name,
  });
}
