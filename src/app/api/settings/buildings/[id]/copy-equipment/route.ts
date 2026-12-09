import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { BUILDING_OUT_OF_SCOPE_ERROR, buildingInScope } from "@/lib/point-scope";
import { ensureRoomMirrorArea } from "@/lib/area-building-sync";
import { planEquipmentCopy } from "@/lib/equipment-copy";
import { isFryerEquipmentType } from "@/lib/fryer-oil-equipment-link";
import { syncFryerOilDocumentsSafe } from "@/lib/fryer-oil-equipment-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  fromBuildingId: z.string().min(1),
});

/**
 * POST /api/settings/buildings/[id]/copy-equipment { fromBuildingId }
 *
 * Оборудование соседнего объекта — на этот (2026-12-09, сеть из 17 объектов
 * с одинаковыми холодильниками и УФ-лампами). Правила — `equipment-copy.ts`.
 * Копируются название, тип, норма температуры, модель и ресурс лампы.
 * Заводской номер, датчик, наработка лампы и «Кто заполняет» у каждой
 * единицы свои — не копируются.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);
  const { id: targetId } = await ctx.params;

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await request.json());
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0]?.message ?? "Bad input" }, { status: 400 });
    }
    throw err;
  }
  if (body.fromBuildingId === targetId) {
    return NextResponse.json({ error: "Выберите другой объект" }, { status: 400 });
  }

  const [target, source, organization] = await Promise.all([
    db.building.findFirst({
      where: { id: targetId, organizationId: orgId },
      select: { id: true, rooms: { select: { id: true, name: true } } },
    }),
    db.building.findFirst({
      where: { id: body.fromBuildingId, organizationId: orgId },
      select: { id: true },
    }),
    db.organization.findUnique({ where: { id: orgId }, select: { perLocationJournals: true } }),
  ]);
  if (!target || !source) {
    return NextResponse.json({ error: "Объект не найден" }, { status: 404 });
  }
  // Руководитель объекта копирует только между своими объектами.
  if (!buildingInScope(auth.session.user, target.id) || !buildingInScope(auth.session.user, source.id)) {
    return NextResponse.json({ error: BUILDING_OUT_OF_SCOPE_ERROR }, { status: 403 });
  }

  const [units, targetAreas, orgEquipment] = await Promise.all([
    db.equipment.findMany({
      where: { area: { organizationId: orgId, buildingId: source.id } },
      orderBy: [{ area: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        type: true,
        tempMin: true,
        tempMax: true,
        lampModel: true,
        lampLifetimeHours: true,
        area: { select: { name: true } },
      },
    }),
    db.area.findMany({
      where: { organizationId: orgId, buildingId: target.id },
      select: { id: true, name: true },
    }),
    db.equipment.findMany({
      where: { area: { organizationId: orgId } },
      select: { id: true, name: true, area: { select: { buildingId: true } } },
    }),
  ]);

  const perObject = organization?.perLocationJournals === true;
  const plan = planEquipmentCopy({
    units: units.map((unit) => ({ ...unit, areaName: unit.area.name })),
    targetBuildingId: target.id,
    targetAreas,
    targetRooms: target.rooms,
    existing: orgEquipment.map((item) => ({
      id: item.id,
      name: item.name,
      buildingId: perObject ? item.area.buildingId : null,
    })),
    perObject,
  });

  // Цех помещения создаётся один раз, даже если в помещении несколько единиц.
  const areaByRoom = new Map<string, string>();
  const roomById = new Map(target.rooms.map((room) => [room.id, room]));
  let fryers = false;
  for (const { unit, place } of plan.create) {
    let areaId: string;
    if ("areaId" in place) {
      areaId = place.areaId;
    } else {
      const cached = areaByRoom.get(place.roomId);
      const room = roomById.get(place.roomId)!;
      areaId =
        cached ??
        (await ensureRoomMirrorArea({
          organizationId: orgId,
          room: { id: room.id, name: room.name, buildingId: target.id },
        }));
      areaByRoom.set(place.roomId, areaId);
    }
    await db.equipment.create({
      data: {
        name: unit.name,
        type: unit.type,
        tempMin: unit.tempMin,
        tempMax: unit.tempMax,
        lampModel: unit.lampModel,
        lampLifetimeHours: unit.lampLifetimeHours,
        areaId,
      },
    });
    if (isFryerEquipmentType(unit.type)) fryers = true;
  }

  // Фритюрница сама появляется в журнале фритюра — как при создании вручную.
  if (fryers) await syncFryerOilDocumentsSafe(orgId);

  return NextResponse.json({
    ok: true,
    copied: plan.create.length,
    duplicates: plan.duplicates.length,
    missingPlaces: plan.missingPlaces,
  });
}
