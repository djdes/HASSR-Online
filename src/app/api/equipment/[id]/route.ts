import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { isUvLampEquipment } from "@/lib/uv-lamp";
import { syncUvDocumentPoints } from "@/lib/uv-document-points";
import { parseEquipmentExtras } from "@/lib/equipment-extras";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { resolveEquipmentArea } from "@/lib/area-building-sync";
import { isFryerEquipmentType } from "@/lib/fryer-oil-equipment-link";
import { syncFryerOilDocumentsSafe } from "@/lib/fryer-oil-equipment-sync";
import { recordAuditLog } from "@/lib/audit-log";
import { trashEquipment } from "@/lib/object-trash.server";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { objectPointError } from "@/lib/point-objects";
import { objectPointResponse } from "@/lib/point-objects.server";
import { syncColdEquipmentSensorMapping } from "@/lib/cold-sensor-autofill.server";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  applyEquipmentNormToColdConfig,
  normalizeColdEquipmentDocumentConfig,
} from "@/lib/cold-equipment-document";

/**
 * Разносит норму температуры из справочника по активным журналам
 * холодильников организации. Best-effort: сбой синхронизации не должен
 * ронять сохранение карточки оборудования.
 */
async function syncColdEquipmentNorms(params: {
  organizationId: string;
  sourceEquipmentId: string;
  min: number | null;
  max: number | null;
  name: string;
}) {
  try {
    const documents = await db.journalDocument.findMany({
      where: {
        organizationId: params.organizationId,
        status: "active",
        template: { code: COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE },
      },
      select: { id: true, config: true },
    });

    for (const doc of documents) {
      const current = normalizeColdEquipmentDocumentConfig(doc.config);
      const { config, changed } = applyEquipmentNormToColdConfig(current, {
        sourceEquipmentId: params.sourceEquipmentId,
        min: params.min,
        max: params.max,
        name: params.name,
      });
      if (!changed) continue;
      await db.journalDocument.update({
        where: { id: doc.id },
        data: { config },
      });
    }
  } catch (error) {
    console.error("[equipment] cold norm sync failed", error);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    }

    if (
      !hasFullWorkspaceAccess({
        role: session.user.role,
        isRoot: session.user.isRoot === true,
      })
    ) {
      return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
    }

    const equipment = await db.equipment.findUnique({
      where: { id },
      include: { area: { select: { organizationId: true, buildingId: true } } },
    });

    if (!equipment || equipment.area.organizationId !== getActiveOrgId(session)) {
      return NextResponse.json({ error: "Оборудование не найдено" }, { status: 404 });
    }
    // Руководитель точки правит только оборудование своей точки (аудит точек, 2026-11-01).
    const outOfScope = objectPointResponse(session.user, equipment.area.buildingId);
    if (outOfScope) return outOfScope;

    const body = await request.json().catch(() => ({}));
    const { name, type, serialNumber, tempMin, tempMax, tuyaDeviceId } = body;

    // Раньше: name.trim() крашил 500'кой если name был числом/null/object.
    if (typeof name !== "string" || name.trim().length === 0) {
      return NextResponse.json({ error: "Название обязательно" }, { status: 400 });
    }

    // Помещение: цех организации или помещение точки без цеха (цех
    // создаётся с точкой помещения). Не передано — остаётся прежнее.
    // Перенос — только в цех своей точки.
    const place = await resolveEquipmentArea(
      getActiveOrgId(session),
      { areaId: body?.areaId, roomId: body?.roomId },
      (buildingId) => objectPointError(session.user, buildingId),
    );
    if (!place.ok) {
      return NextResponse.json({ error: place.error }, { status: place.status ?? 400 });
    }

    // tempMin/tempMax — finite numbers либо null. Раньше Number("abc")
    // = NaN записывалось в БД, потом ломались температурные графики.
    function parseTemp(value: unknown): number | null | "invalid" {
      if (value === undefined || value === null || value === "") return null;
      const n = Number(value);
      if (!Number.isFinite(n)) return "invalid";
      return n;
    }
    const parsedTempMin = parseTemp(tempMin);
    const parsedTempMax = parseTemp(tempMax);
    if (parsedTempMin === "invalid" || parsedTempMax === "invalid") {
      return NextResponse.json(
        { error: "Температура должна быть числом" },
        { status: 400 }
      );
    }
    // Норму «от 6 до 2» сохранить было можно, и тогда журнал помечал
    // отклонением ЛЮБОЙ замер — журнал выглядел сломанным.
    if (
      parsedTempMin !== null &&
      parsedTempMax !== null &&
      parsedTempMin > parsedTempMax
    ) {
      return NextResponse.json(
        { error: "Минимальная температура не может быть больше максимальной" },
        { status: 400 }
      );
    }

    const nextTuyaDeviceId =
      typeof tuyaDeviceId === "string" && tuyaDeviceId.trim()
        ? tuyaDeviceId.trim().slice(0, 100)
        : null;
    if ((nextTuyaDeviceId || (typeof type === "string" && !["fridge", "refrigerator", "freezer"].includes(type.trim()))) && await db.smartLifeSensorBinding.findFirst({
      where: { equipmentId: id, connection: { organizationId: getActiveOrgId(session) } }, select: { id: true },
    })) {
      const t = await getTranslations("smartLife");
      return NextResponse.json({ error: t("errors.bindingConflict") }, { status: 409 });
    }
    const extras = await parseEquipmentExtras(body as Record<string, unknown>, getActiveOrgId(session));
    if (!extras.ok) return NextResponse.json({ error: extras.error }, { status: 400 });

    // Новый IoT-датчик — возможность «Премиума»; отвязать можно всегда.
    if (nextTuyaDeviceId && nextTuyaDeviceId !== equipment.tuyaDeviceId) {
      const feature = await checkPlanFeature(getActiveOrgId(session), "equipmentConnect", "equipment:update");
      if (!feature.ok) return limitResponse(feature);
    }

    const updated = await db.equipment.update({
      where: { id },
      data: {
        ...extras.patch,
        name: name.trim().slice(0, 200),
        type: typeof type === "string" && type.trim() ? type.trim().slice(0, 50) : equipment.type,
        areaId: place.areaId ?? equipment.areaId,
        serialNumber:
          typeof serialNumber === "string" && serialNumber.trim()
            ? serialNumber.trim().slice(0, 100)
            : null,
        tempMin: parsedTempMin,
        tempMax: parsedTempMax,
        tuyaDeviceId: nextTuyaDeviceId,
      },
    });

    // Журнал действий: какие поля карточки изменились (норма, тип, цех…).
    const changed: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of [
      "name",
      "type",
      "areaId",
      "serialNumber",
      "tempMin",
      "tempMax",
      "tuyaDeviceId",
    ] as const) {
      const from = equipment[key] ?? null;
      const to = updated[key] ?? null;
      if (from !== to) changed[key] = { from, to };
    }
    if (Object.keys(changed).length > 0) {
      await recordAuditLog({
        request,
        session,
        organizationId: equipment.area.organizationId,
        action: "equipment.update",
        entity: "equipment",
        entityId: id,
        details: { equipmentName: updated.name, changed },
      });
    }

    // Новая норма должна дойти до уже созданных журналов холодильников.
    // Строка документа помнит `sourceEquipmentId`, но min/max в ней
    // заморожены: до этого правка нормы в карточке оборудования ни на что
    // не влияла, и журнал продолжал считать отклонением то, что уже в
    // норме. Трогаем только АКТИВНЫЕ документы — закрытые предъявляют
    // инспектору в том виде, в каком их подписали.
    // УФ-лампа температуру не меряет: её нормы в журнал холодильников не несём.
    if (!isUvLampEquipment(updated)) {
      await syncColdEquipmentNorms({
        organizationId: equipment.area.organizationId,
        sourceEquipmentId: id,
        min: parsedTempMin,
        max: parsedTempMax,
        name: updated.name,
      });
    }

    if (equipment.tuyaDeviceId !== updated.tuyaDeviceId || updated.tuyaDeviceId) {
      await syncColdEquipmentSensorMapping({
        equipmentId: updated.id,
        name: updated.name,
        type: updated.type,
        tuyaDeviceId: updated.tuyaDeviceId,
        previousTuyaDeviceId: equipment.tuyaDeviceId,
      }).catch((err) => console.warn("[equipment:update] sensor mapping sync failed:", err));
    }

    // Фритюрница: новое имя, точка или тип доходят до журнала фритюра.
    if (isFryerEquipmentType(equipment.type) || isFryerEquipmentType(updated.type)) {
      await syncFryerOilDocumentsSafe(equipment.area.organizationId);
    }

    // Лампу перенесли в цех другой точки — её журнал УФ туда же.
    if (updated.areaId !== equipment.areaId) {
      await syncUvDocumentPoints(equipment.area.organizationId).catch((error) =>
        console.warn("[uv-document-points]", error),
      );
    }

    return NextResponse.json({ equipment: updated });
  } catch (error) {
    console.error("Equipment update error:", error);
    return NextResponse.json({ error: "Внутренняя ошибка сервера" }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    }

    if (
      !hasFullWorkspaceAccess({
        role: session.user.role,
        isRoot: session.user.isRoot === true,
      })
    ) {
      return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
    }

    const equipment = await db.equipment.findUnique({
      where: { id },
      include: { area: { select: { organizationId: true, buildingId: true } } },
    });

    if (!equipment || equipment.area.organizationId !== getActiveOrgId(session)) {
      return NextResponse.json({ error: "Оборудование не найдено" }, { status: 404 });
    }
    // Руководитель точки правит только оборудование своей точки (аудит точек, 2026-11-01).
    const outOfScope = objectPointResponse(session.user, equipment.area.buildingId);
    if (outOfScope) return outOfScope;

    // В корзину на 30 дней: снимок + удаление; фритюр синхронизирует trashEquipment.
    const [trashId] = await trashEquipment({
      organizationId: equipment.area.organizationId,
      equipmentIds: [id],
      actorId: session.user.id ?? null,
    });

    return NextResponse.json({ success: true, trashId });
  } catch (error) {
    console.error("Equipment deletion error:", error);
    return NextResponse.json({ error: "Внутренняя ошибка сервера" }, { status: 500 });
  }
}
