import { NextResponse } from "next/server";
import { OFFICE_BUILDING_KIND } from "@/lib/building-scope";
import { buildingTargets } from "@/lib/building-targets";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { NOT_READ_ONLY_USER_WHERE } from "@/lib/permission-presets";
import { resolveKioskContext } from "@/lib/kiosk-context";
import { canOpenInspectionFromKiosk } from "@/lib/kiosk-inspection";
import { kioskOfflineVoucher } from "@/lib/offline/voucher.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/kiosk/roster — список сотрудников общего планшета.
 *
 * По device-cookie отдаём активных сотрудников организации (и точки, если
 * задана) с пометкой, задан ли у каждого ПИН. Без ПИН подписать нельзя —
 * такой сотрудник показывается неактивным с подсказкой обратиться к
 * руководителю.
 */
export async function GET() {
  const ctx = await resolveKioskContext();
  if (!ctx) {
    return NextResponse.json({ error: "Планшет не привязан" }, { status: 401 });
  }

  // Объекты планшета (их может быть несколько, 2026-12-15): их сотрудники и те, кто без точки.
  const deviceBuildingIds = ctx.device.buildingIds;
  const buildingFilter = deviceBuildingIds.length
    ? { OR: [{ buildingIds: { hasSome: deviceBuildingIds } }, { buildingIds: { isEmpty: true } }] }
    : {};
  const points = deviceBuildingIds.length
    ? await db.building.findMany({
        where: { id: { in: deviceBuildingIds }, organizationId: ctx.device.organizationId },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true },
      })
    : [];
  // Планшет всей организации (владелец, 2026-12-15): в «Настройках планшета»
  // выбирают, с каким объектом он работает, — нужен список объектов.
  const orgPoints = deviceBuildingIds.length ? [] : await kioskOrgPoints(ctx.device.organizationId);

  // «Роль» только смотрит (наблюдатель, контроль-группа) — планшет от их
  // имени не открывается, в списке их нет (AC14). Всё через AND: у ростера
  // свой AND, у фильтра объектов и «только смотрит» — свои OR.
  const users = await db.user.findMany({
    where: { AND: [{ organizationId: ctx.device.organizationId }, ORG_ROSTER_WHERE, buildingFilter, NOT_READ_ONLY_USER_WHERE] },
    select: { id: true, name: true, positionTitle: true, role: true, isRoot: true, canManageSettings: true, permissionPreset: true, qrPinHash: true, kioskPhotoConsentAt: true },
    orderBy: { name: "asc" },
  });

  return NextResponse.json({
    device: { id: ctx.device.id, label: ctx.device.label },
    // Для работы без связи: от чьего имени планшет держит данные и отправляет
    // записи (`voucher.server.ts`). null — привязавший ушёл из организации.
    offlineUserId: (await kioskOfflineVoucher())?.userId ?? null,
    // Объекты планшета полностью (шапка экрана); пусто — все объекты организации.
    points,
    allObjects: deviceBuildingIds.length === 0,
    // Объекты организации — только у планшета всей организации (выбор в настройках).
    orgPoints,
    organization: { name: ctx.organization.name },
    idleLockSeconds: ctx.organization.kioskIdleLockSeconds,
    photoRequired: ctx.organization.kioskPhotoRequired,
    employees: users.map((u) => ({
      id: u.id,
      name: u.name,
      positionTitle: u.positionTitle,
      hasPin: Boolean(u.qrPinHash),
      photoConsent: Boolean(u.kioskPhotoConsentAt),
      // «Пришла проверка»: кого показывать в списке тех, кто открывает журналы проверяющему.
      canOpenInspection: canOpenInspectionFromKiosk(u),
    })),
  });
}

/**
 * Объекты, из которых планшет всей организации выбирает свой. Только когда
 * журналы организации разделены по объектам — как в пакете для работы без
 * связи (`buildingTargets`, `pack.server.ts`): иначе у объекта нет своих
 * журналов и выбор ничего бы не менял. Офис — не объект (владелец, 2026-11-23).
 */
async function kioskOrgPoints(organizationId: string): Promise<Array<{ id: string; name: string }>> {
  const targets = (await buildingTargets(organizationId)).filter((id): id is string => id !== null);
  if (targets.length === 0) return [];
  return db.building.findMany({
    where: { organizationId, id: { in: targets }, NOT: { kind: OFFICE_BUILDING_KIND } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
}
