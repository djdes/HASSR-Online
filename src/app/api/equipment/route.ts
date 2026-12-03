import { NextResponse } from "next/server";
import { parseEquipmentExtras } from "@/lib/equipment-extras";
import { ZodError } from "zod";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { equipmentSchema } from "@/lib/validators";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { resolveEquipmentArea } from "@/lib/area-building-sync";
import { isFryerEquipmentType } from "@/lib/fryer-oil-equipment-link";
import { syncFryerOilDocumentsSafe } from "@/lib/fryer-oil-equipment-sync";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { equipmentBuildingWhere } from "@/lib/building-scope";
import { documentRowsPointId } from "@/lib/document-point-rows";
import { objectPointError } from "@/lib/point-objects";
import { visibleObjectBuildingIds } from "@/lib/point-objects.server";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { syncColdEquipmentSensorMapping } from "@/lib/cold-sensor-autofill.server";

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json(
        { error: "Не авторизован" },
        { status: 401 }
      );
    }

    // `?documentId=` — справочник для окна документа: у документа точки
    // только оборудование её цехов и цехов без точки (2026-10-31: «Добавить
    // оборудование» в журнале холодильников предлагало чужие холодильники).
    const organizationId = getActiveOrgId(session);
    const documentId = new URL(request.url).searchParams.get("documentId");
    const document = documentId
      ? await db.journalDocument.findFirst({
          where: { id: documentId, organizationId },
          select: { buildingId: true },
        })
      : null;
    // Документ чужой точки — как чужой организации (2026-11-01, «точка видит только своё»).
    if (document && !(await canSeeDocumentPoint(session, document.buildingId))) {
      return NextResponse.json({ error: "Документ не найден" }, { status: 404 });
    }
    const pointId = document ? await documentRowsPointId(organizationId, document.buildingId) : null;
    // Без документа и у общего документа (без точки) — оборудование точек
    // человека и общее (аудит точек, 2026-11-01: раньше любой сотрудник
    // получал оборудование всей организации).
    const visibleIds = pointId ? null : await visibleObjectBuildingIds(session);
    const pointFilter = visibleIds
      ? { OR: [{ area: { buildingId: { in: visibleIds } } }, { area: { buildingId: null } }] }
      : equipmentBuildingWhere(pointId);

    const equipment = await db.equipment.findMany({
      where: {
        area: { organizationId },
        ...pointFilter,
      },
      orderBy: { name: "asc" },
      include: {
        area: { select: { id: true, name: true, buildingId: true } },
      },
    });

    return NextResponse.json({ equipment });
  } catch (error) {
    console.error("Equipment list error:", error);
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
    const validatedData = equipmentSchema.parse(body);

    // Норму «от 6 до 2» сохранить было можно, и тогда журнал помечал
    // отклонением ЛЮБОЙ замер — журнал выглядел сломанным.
    if (
      validatedData.tempMin != null &&
      validatedData.tempMax != null &&
      validatedData.tempMin > validatedData.tempMax
    ) {
      return NextResponse.json(
        { error: "Минимальная температура не может быть больше максимальной" },
        { status: 400 }
      );
    }

    // Помещение — цех организации или помещение точки без цеха (тогда
    // цех создаётся с точкой помещения, 2026-10-17).
    // Руководитель точки — только в цех своей точки (аудит точек, 2026-11-01).
    const place = await resolveEquipmentArea(
      getActiveOrgId(session),
      { areaId: validatedData.areaId, roomId: validatedData.roomId },
      (buildingId) => objectPointError(session.user, buildingId),
    );
    if (!place.ok || !place.areaId) {
      return NextResponse.json(
        { error: place.ok ? "Выберите помещение" : place.error },
        { status: place.ok ? 404 : (place.status ?? 404) }
      );
    }

    const extras = await parseEquipmentExtras(body as Record<string, unknown>, getActiveOrgId(session));
    if (!extras.ok) return NextResponse.json({ error: extras.error }, { status: 400 });

    // IoT-датчик — возможность «Премиума» (и пробного периода).
    if (validatedData.tuyaDeviceId) {
      const feature = await checkPlanFeature(getActiveOrgId(session), "equipmentConnect", "equipment:create");
      if (!feature.ok) return limitResponse(feature);
    }

    const equipment = await db.equipment.create({
      data: {
        ...extras.patch,
        name: validatedData.name,
        type: validatedData.type,
        serialNumber: validatedData.serialNumber || null,
        tempMin: validatedData.tempMin ?? null,
        tempMax: validatedData.tempMax ?? null,
        tuyaDeviceId: validatedData.tuyaDeviceId || null,
        areaId: place.areaId,
      },
    });

    // Фритюрница сама появляется в журнале фритюра (2026-10-17).
    if (isFryerEquipmentType(equipment.type)) {
      await syncFryerOilDocumentsSafe(getActiveOrgId(session));
    }

    if (equipment.tuyaDeviceId) {
      await syncColdEquipmentSensorMapping({
        equipmentId: equipment.id,
        name: equipment.name,
        type: equipment.type,
        tuyaDeviceId: equipment.tuyaDeviceId,
      }).catch((err) => console.warn("[equipment:create] sensor mapping sync failed:", err));
    }

    return NextResponse.json({ equipment }, { status: 201 });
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

    console.error("Equipment creation error:", error);
    return NextResponse.json(
      { error: "Внутренняя ошибка сервера" },
      { status: 500 }
    );
  }
}
