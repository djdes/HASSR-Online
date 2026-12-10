import { NextResponse } from "next/server";
import { OBJECT_FILLER_DENIED, canFillObject } from "@/lib/object-fillers";
import { z } from "zod";
import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { clientIp } from "@/lib/client-ip";
import { buildingWhere } from "@/lib/building-scope";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  climateCorrectionKey,
  climateRoomFromDirectory,
  isClimateValueOutOfRange,
  normalizeClimateDocumentConfig,
  normalizeClimateRoomNorms,
} from "@/lib/climate-document";
import {
  findClimateRowForRoom,
  mergeClimateCorrections,
  mergeClimateMeasurement,
  mergeClimateReadingPhoto,
  pickNearestControlTime,
} from "@/lib/climate-fill";
import { readingPhotoExists } from "@/lib/reading-photo-store";
import { isReadingPhotoUrl } from "@/lib/reading-photos";
import { resolveReadingPhotoForSave } from "@/lib/reading-photo-fixation";
import { getReadingPhotoSettings } from "@/lib/reading-photo-fixation.server";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { QR_POINT_DENIED, QR_POINT_DENIED_CODE, loadQrPointScope, worksAtQrPoint } from "@/lib/qr-point-roster";
import { ensureQrPeriodDocuments, qrRolloverMessage } from "@/lib/journal-qr-rollover";
import { normalizeQrFillMode } from "@/lib/qr-fill-actor";
import { resolveOfflineObjectActor, withOfflineIdempotency } from "@/lib/offline/envelope.server";
import { readObjectPassCookie, resolveObjectActor } from "@/lib/qr-object-pass";
import { verifyQrFillTokenFor } from "@/lib/qr-fill-token";
import {
  QR_FILL_RATE_LIMIT_ERROR,
  qrFillRateKey,
  recordQrFillAudit,
} from "@/lib/qr-fill-audit";
import { qrFillRateLimiter } from "@/lib/rate-limit";
import {
  processTemperatureReading,
  subjectKeyForDocumentItem,
} from "@/lib/temperature-deviations";
import { orgTodayKey } from "@/lib/timezone";
import { decodeRouteParam } from "@/lib/route-param";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/room-fill/[roomId] — показание климата с QR-плаката склада.
 *
 * Сессии нет: доступ даёт подписанный токен плаката. Путь записи:
 *   токен → помещение → организация → активный на сегодня документ
 *   `climate_control` точки помещения → строка помещения (нет — добавим из
 *   справочника) → ближайший срок контроля → `measurements[строка][срок]`
 *   в записи сотрудника за сегодня. Соседние помещения и сроки не трогаем.
 */
const bodySchema = z
  .object({
    token: z.string().min(10),
    employeeId: z.string().min(1),
    /** PIN сотрудника — в режиме `qrFillMode = "pin"`. */
    pin: z.string().max(12).optional(),
    /** Пропуск визита после шага PIN (`/api/qr-fill/pass`). */
    pass: z.string().max(300).optional(),
    temperature: z.number().min(-60).max(80).optional(),
    humidity: z.number().min(0).max(100).optional(),
    /**
     * «Что сделали» при выходе за норму. Для проверки СанПиН голого числа
     * мало: в журнале должно быть видно и причину, и действие.
     */
    correction: z.string().trim().max(300).optional(),
    /**
     * Фото к замеру температуры (кнопка «Фото», 2026-09-26): ссылка из
     * `/api/qr-fill/reading-photo`. Ложится в `readingPhotos` замера и
     * видна в бланке рядом со значением.
     */
    photo: z.string().max(200).optional(),
  })
  .refine((body) => typeof body.temperature === "number" || typeof body.humidity === "number", {
    message: "Введите температуру или влажность",
  });

export async function POST(
  request: Request,
  ctx: { params: Promise<{ roomId: string }> }
) {
  return withOfflineIdempotency(request, "climate_control", () => handlePost(request, ctx));
}

async function handlePost(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> }
) {
  const roomId = decodeRouteParam((await params).roomId);

  if (!qrFillRateLimiter.consume(qrFillRateKey(clientIp(request), "room", roomId))) {
    return NextResponse.json({ error: QR_FILL_RATE_LIMIT_ERROR, errorCode: "equipmentFill.errors.rateLimit" }, { status: 429 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch (error) {
    const message =
      error instanceof z.ZodError ? error.issues[0]?.message ?? "Некорректные данные" : "Некорректные данные";
    const missingMetrics = error instanceof z.ZodError && error.issues[0]?.code === "custom" && error.issues[0]?.path.length === 0;
    return NextResponse.json({ error: message, errorCode: missingMetrics ? "roomFill.errors.enterTemperatureOrHumidity" : "equipmentFill.errors.invalidData" }, { status: 400 });
  }

  const verify = verifyQrFillTokenFor(body.token, "room", roomId);
  if (!verify.ok) {
    return NextResponse.json(
      {
        error: "QR-код недействителен для этого помещения.",
        errorCode: "roomFill.errors.invalidCode",
        code: verify.reason,
      },
      { status: 401 }
    );
  }

  const room = await db.room.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      name: true,
      climateNorms: true,
      buildingId: true,
      fillerUserIds: true,
      building: {
        select: {
          organizationId: true,
          organization: { select: { timezone: true, qrFillMode: true } },
        },
      },
    },
  });
  if (!room) {
    return NextResponse.json({ error: "Помещение не найдено", errorCode: "roomFill.errors.roomNotFound" }, { status: 404 });
  }
  const organizationId = room.building.organizationId;
  const timezone = room.building.organization.timezone || "Europe/Moscow";

  // Запись без связи (заголовки `x-offline-*` + сессия устройства): автор и
  // время берутся из неё; обычный запрос — как раньше.
  const mode = normalizeQrFillMode(room.building.organization.qrFillMode);
  const offlineActor = await resolveOfflineObjectActor(request, { mode, organizationId, employeeId: body.employeeId, timeZone: timezone });
  const actor = offlineActor
    ? offlineActor.actor
    : await resolveObjectActor({
        mode,
        organizationId,
        employeeId: body.employeeId,
        pin: body.pin,
        pass: body.pass,
        cookiePass: await readObjectPassCookie(organizationId),
      });
  const now = offlineActor?.now ?? new Date();
  const offline = offlineActor?.offline ?? null;
  // Климат помещения выключен — замер по старому плакату не нужен (владелец,
  // 2026-12-10). Записанное без связи, пока климат был включён, — сохраняем.
  if (!offline && normalizeClimateRoomNorms(room.climateNorms) === null) {
    return NextResponse.json(
      { error: "В этом помещении контроль климата выключен — замер не нужен.", errorCode: "roomFill.errors.climateOff" },
      { status: 409 }
    );
  }
  if (!actor.ok) {
    return NextResponse.json({ error: actor.error, errorCode: actor.errorCode, ...(actor.errorParams ? { errorParams: actor.errorParams } : {}) }, { status: actor.status });
  }

  const employee = await db.user.findFirst({
    where: { id: body.employeeId, organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true, name: true, role: true, canManageSettings: true, buildingIds: true },
  });
  // Точка помещения: записывают только сотрудники этой точки (как в списке на плакате).
  if (employee && !worksAtQrPoint(await loadQrPointScope(organizationId, room.buildingId), employee.buildingIds)) {
    return NextResponse.json({ error: QR_POINT_DENIED, errorCode: QR_POINT_DENIED_CODE }, { status: 403 });
  }
  // «Кто заполняет»: закреплённое помещение — только своим (и руководству).
  if (employee && !canFillObject(room.fillerUserIds, employee)) {
    return NextResponse.json({ error: OBJECT_FILLER_DENIED, errorCode: "equipmentFill.errors.objectDenied" }, { status: 403 });
  }
  if (!employee) {
    return NextResponse.json({ error: "Сотрудник не найден", errorCode: "equipmentFill.errors.employeeNotFound" }, { status: 404 });
  }

  // «Фотофиксация показаний» организации (2026-09-27): выключена — присланное
  // фото не прикладываем; «Фото обязательно» — температура без снимка не
  // принимается (одна влажность — без фото). Фото — к температуре и только
  // наша ссылка на снимок, который есть в каталоге.
  const photoSettings = await getReadingPhotoSettings(organizationId, "climate_control");
  const photoDecision = resolveReadingPhotoForSave({
    settings: photoSettings,
    hasReading: typeof body.temperature === "number",
    photo: body.photo ?? null,
  });
  if (!photoDecision.ok) {
    console.info(`[reading-photo] save refused: photo required room=${room.id} org=${organizationId} user=${employee.id}`);
    return NextResponse.json({ code: photoDecision.code, error: photoDecision.error, errorCode: "equipmentFill.photo.requiredError" }, { status: photoDecision.status });
  }
  if (photoDecision.ignored) {
    console.info(`[reading-photo] photo ignored: fixation off room=${room.id} org=${organizationId} user=${employee.id}`);
  }
  const photo = photoDecision.photo;
  if (photo && !(isReadingPhotoUrl(photo) && (await readingPhotoExists(photo)))) {
    return NextResponse.json(
      {
        error: photoSettings.required
          ? "Фото не найдено — снимите ещё раз"
          : "Фото не найдено — снимите ещё раз или сохраните замер без фото",
        errorCode: photoSettings.required ? "equipmentFill.errors.photoNotFound" : "equipmentFill.errors.photoNotFoundOptional",
      },
      { status: 400 }
    );
  }

  const dateKey = orgTodayKey(timezone, now);
  const day = new Date(`${dateKey}T00:00:00.000Z`);

  // Период сменился, пока форма была открыта (или это первый скан нового
  // периода) — документ климата точки по образцу прошлого, а не 409.
  const rollover = await ensureQrPeriodDocuments({
    organizationId,
    templateCode: CLIMATE_DOCUMENT_TEMPLATE_CODE,
    todayKey: dateKey,
    anchor: { buildingId: room.buildingId },
    source: "room-fill",
  });
  const documents = await db.journalDocument.findMany({
    where: {
      organizationId,
      status: "active",
      template: { code: CLIMATE_DOCUMENT_TEMPLATE_CODE },
      dateFrom: { lte: day },
      dateTo: { gte: day },
      ...buildingWhere(room.buildingId),
    },
    select: { id: true, config: true, buildingId: true },
    orderBy: [{ dateFrom: "desc" }, { createdAt: "desc" }],
  });
  // Сначала документ, где помещение уже есть; затем документ своей точки.
  const document =
    documents.find((doc) => findClimateRowForRoom(normalizeClimateDocumentConfig(doc.config), roomId)) ??
    documents.find((doc) => doc.buildingId === room.buildingId) ??
    documents[0];
  if (!document) {
    return NextResponse.json(
      {
        code: "no-active-document",
        errorCode: rollover.reason === "period-closed" ? "roomFill.errors.periodClosed" : rollover.reason === "org-paused" ? "roomFill.errors.orgPaused" : "roomFill.errors.noDocument",
        error:
          rollover.reason === "period-closed" || rollover.reason === "org-paused"
            ? qrRolloverMessage(rollover.reason)
            : "На сегодня нет активного журнала температуры. Попросите управляющего создать документ.",
      },
      { status: 409 }
    );
  }

  const rawConfig =
    document.config && typeof document.config === "object" && !Array.isArray(document.config)
      ? (document.config as Record<string, unknown>)
      : {};
  const config = normalizeClimateDocumentConfig(document.config);
  let row = findClimateRowForRoom(config, roomId);
  if (!row) {
    // Помещения нет в документе — добавляем строку из справочника, иначе
    // замер лёг бы в данные, но в бланке его бы не было видно.
    row = climateRoomFromDirectory(room);
    await db.journalDocument.update({
      where: { id: document.id },
      data: { config: { ...rawConfig, rooms: [...config.rooms, row] } as Prisma.InputJsonValue },
    });
  }

  const slot = pickNearestControlTime(config.controlTimes, now, timezone);

  const temperatureOutOfRange = isClimateValueOutOfRange(body.temperature, row.temperature);
  const humidityOutOfRange = isClimateValueOutOfRange(body.humidity, row.humidity);
  // Отклонение → комментарий обязателен: иначе в журнале остаётся голое
  // число, и проверяющий не видит ни причины, ни действия.
  const correction = body.correction?.trim() ?? "";
  if ((temperatureOutOfRange || humidityOutOfRange) && !correction) {
    return NextResponse.json(
      {
        code: "correction-required",
        errorCode: "equipmentFill.errors.correctionRequired",
        error:
          "Замер вне нормы. Напишите, что вы сделали — без этого запись в журнал не принимается.",
      },
      { status: 400 }
    );
  }

  const existing = await db.journalDocumentEntry.findUnique({
    where: { documentId_employeeId_date: { documentId: document.id, employeeId: employee.id, date: day } },
    select: { data: true },
  });
  let data = mergeClimateMeasurement(existing?.data ?? null, row.id, slot, {
    temperature: body.temperature,
    humidity: body.humidity,
  });
  if (correction) {
    // Комментарий держится за свой замер: ключ `помещение:срок:метрика` —
    // тот же, из которого его читают бланк и печать.
    data = mergeClimateCorrections(data, {
      ...(temperatureOutOfRange
        ? { [climateCorrectionKey(row.id, slot, "temperature")]: correction }
        : {}),
      ...(humidityOutOfRange
        ? { [climateCorrectionKey(row.id, slot, "humidity")]: correction }
        : {}),
    });
  }
  if (photo && row.temperature.enabled) {
    // Снимок дисплея держится за свой замер — ключ тот же, что у комментария.
    data = mergeClimateReadingPhoto(data, climateCorrectionKey(row.id, slot, "temperature"), photo);
  }
  await db.journalDocumentEntry.upsert({
    where: { documentId_employeeId_date: { documentId: document.id, employeeId: employee.id, date: day } },
    create: { documentId: document.id, employeeId: employee.id, date: day, data: data as Prisma.InputJsonValue },
    update: { data: data as Prisma.InputJsonValue },
  });

  if (typeof body.temperature === "number" && row.temperature.enabled) {
    await processTemperatureReading({
      organizationId,
      subjectKey: subjectKeyForDocumentItem(document.id, row.id),
      subjectName: row.name,
      value: body.temperature,
      tempMin: row.temperature.min,
      tempMax: row.temperature.max,
      documentId: document.id,
      source: `${employee.name} (QR)`,
      areaName: room.name,
      now,
    });
  }

  const photoAttached = Boolean(photo && row.temperature.enabled);
  await recordQrFillAudit({
    request,
    organizationId,
    kind: "room",
    objectId: room.id,
    objectName: room.name,
    employee,
    documentIds: [document.id],
    dateKey,
    slot,
    temperature: body.temperature,
    humidity: body.humidity,
    outOfRange: temperatureOutOfRange || humidityOutOfRange,
    ...(photoAttached ? { values: { photo } } : {}),
    ...(offline ? { offline } : {}),
  });
  if (photoAttached) {
    console.info(`[reading-photo] attached room=${room.id} doc=${document.id} slot=${slot} org=${organizationId} user=${employee.id}`);
  }

  return NextResponse.json({
    ok: true,
    documentId: document.id,
    dateKey,
    slot,
    temperatureOutOfRange,
    humidityOutOfRange,
    ...(photoAttached ? { photoAttached: true } : {}),
  });
}
