import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { areaSchema } from "@/lib/validators";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { guessRoomKind } from "@/lib/orphan-areas";
import { resolveBuildingInput, soleBuildingId } from "@/lib/area-building-sync";
import { isPointScoped } from "@/lib/point-scope";
import { objectPointResponse, visibleObjectBuildingIds } from "@/lib/point-objects.server";
import { ROOM_EDITOR_SELECT } from "@/lib/room-editor-select";
import { newRoomClimateNorms } from "@/lib/climate-document";
import { syncRoomClimateDocuments } from "@/lib/climate-room-membership.server";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json(
        { error: "Не авторизован" },
        { status: 401 }
      );
    }

    // Цеха точек человека и общие (аудит точек, 2026-11-01: раньше — вся организация).
    const visibleIds = await visibleObjectBuildingIds(session);
    const areas = await db.area.findMany({
      where: {
        organizationId: getActiveOrgId(session),
        ...(visibleIds ? { OR: [{ buildingId: { in: visibleIds } }, { buildingId: null }] } : {}),
      },
      orderBy: { name: "asc" },
      include: {
        building: { select: { id: true, name: true } },
        _count: { select: { equipment: true } },
      },
    });

    return NextResponse.json({ areas });
  } catch (error) {
    console.error("Areas list error:", error);
    return NextResponse.json(
      { error: "Внутренняя ошибка сервера" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json(
        { error: "Не авторизован" },
        { status: 401 }
      );
    }

    if (
      !hasFullWorkspaceAccess({
        role: session.user.role,
        isRoot: session.user.isRoot === true,
      })
    ) {
      return NextResponse.json(
        { error: "Это действие доступно руководителю" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const validatedData = areaSchema.parse(body);
    const orgId = getActiveOrgId(session);

    // Точка цеха (2026-10-17): выбранная в окне; не выбрана — единственная
    // точка организации. Чужая точка — 400.
    const buildingInput = await resolveBuildingInput(orgId, validatedData.buildingId);
    if (!buildingInput.ok) {
      return NextResponse.json({ error: "Точка не найдена" }, { status: 400 });
    }
    // Руководитель точки без выбора — его единственная точка.
    const scope = isPointScoped(session.user) ? (session.user.pointScope ?? []) : [];
    const buildingId =
      buildingInput.buildingId === undefined
        ? scope.length === 1
          ? scope[0]
          : await soleBuildingId(orgId)
        : buildingInput.buildingId;
    // Руководитель точки создаёт цеха только своей точки; цех без точки — офис.
    const outOfScope = objectPointResponse(session.user, buildingId);
    if (outOfScope) return outOfScope;

    const area = await db.area.create({
      data: {
        name: validatedData.name,
        description: validatedData.description || null,
        organizationId: orgId,
        buildingId,
      },
    });

    // Помещение цеха — в ответе: страница «Цеха» сразу открывает его полное
    // окно (уборка, ответственные, климат), как «Настроить» у объекта.
    let room = null;
    // Обратное зеркало Area → Room (к зеркалу Room → Area в
    // api/settings/rooms/route.ts): новый цех сразу появляется и как
    // помещение для уборки/климата — в точке цеха. Точки нет — не угадать,
    // куда класть; и только если помещения с таким названием (без учёта
    // регистра) в этой точке ещё нет. Best-effort: цех уже создан, сбой
    // здесь не должен ронять ответ.
    try {
      if (buildingId) {
        const sameRoom = await db.room.findFirst({
          where: {
            buildingId,
            name: { equals: area.name, mode: "insensitive" },
          },
          select: { id: true },
        });
        room = sameRoom
          ? await db.room.findUnique({ where: { id: sameRoom.id }, select: ROOM_EDITOR_SELECT })
          : await db.room.create({
              data: {
                buildingId,
                name: area.name,
                kind: guessRoomKind(area.name),
                // Новое помещение сразу с климатом (2026-12-10).
                climateNorms: newRoomClimateNorms(),
              },
              select: ROOM_EDITOR_SELECT,
            });
        if (room && !sameRoom) {
          await syncRoomClimateDocuments({ organizationId: orgId, roomId: room.id }).catch((error) => {
            console.error("[areas] climate journal sync failed", error);
          });
        }
      }
    } catch (mirrorError) {
      console.error("Area → Room mirror failed:", mirrorError);
    }

    return NextResponse.json({ area, room }, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "Некорректные данные",
          details: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("Area creation error:", error);
    return NextResponse.json(
      { error: "Внутренняя ошибка сервера" },
      { status: 500 }
    );
  }
}
