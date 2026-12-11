import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { objectPointResponse } from "@/lib/point-objects.server";
import { worksAtBuilding } from "@/lib/building-scope";
import { buildingTargets } from "@/lib/building-targets";
import { syncRoomChecklistItems } from "@/lib/cleaning-room-checklist-sync";
import { parseScopeSteps, type ScopeStep } from "@/lib/cleaning-document";
import { ROOM_KINDS } from "@/lib/room-kinds";
import { moveRoomMirrorArea, renameRoomMirrorArea } from "@/lib/area-building-sync";
import { syncUvDocumentPoints } from "@/lib/uv-document-points";
import { syncPointDocumentRows } from "@/lib/point-document-rows-sync";
import { normalizeClimateRoomNorms } from "@/lib/climate-document";
import { syncRoomClimateDocuments } from "@/lib/climate-room-membership.server";
import { trashRooms } from "@/lib/object-trash.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ClimateMetricSchema = z
  .object({
    enabled: z.boolean(),
    min: z.number().finite().nullable(),
    max: z.number().finite().nullable(),
  })
  .refine(
    (m) => !m.enabled || m.min === null || m.max === null || m.min <= m.max,
    { message: "Минимум нормы не может быть больше максимума." },
  );

const UpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  /** «Перенести в другой объект» (2026-12-10): объект той же организации. */
  buildingId: z.string().min(1).optional(),
  kind: z.enum(ROOM_KINDS).optional(),
  sortOrder: z.number().int().optional(),
  // Cleaning unification: scope/days/detergent теперь хранятся на Room.
  // См. docs/superpowers/specs/2026-05-08-cleaning-unification.md
  detergent: z.string().max(500).optional().nullable(),
  // Scope-шаги принимаются в двух форматах:
  //  - legacy: string[]
  //  - new:    Array<{ label: string; requirePhoto?: boolean }>
  // parseScopeSteps в БД нормализует оба к { label, requirePhoto? }.
  currentScope: z
    .array(
      z.union([
        z.string().max(300),
        z.object({
          label: z.string().max(300),
          requirePhoto: z.boolean().optional(),
        }),
      ]),
    )
    .max(50)
    .optional(),
  generalScope: z
    .array(
      z.union([
        z.string().max(300),
        z.object({
          label: z.string().max(300),
          requirePhoto: z.boolean().optional(),
        }),
      ]),
    )
    .max(50)
    .optional(),
  currentDays: z.number().int().min(0).max(127).optional(),
  generalDays: z.number().int().min(0).max(127).optional(),
  // 2026-05-08+ schedule-type per scope + monthly day list.
  currentScheduleType: z.enum(["weekly", "monthly"]).optional(),
  generalScheduleType: z.enum(["weekly", "monthly"]).optional(),
  // Дни месяца, «last» и правило «workdays» — выходной переносится на
  // рабочий день (src/lib/month-day-schedule.ts).
  currentMonthDays: z
    .array(z.string().regex(/^([1-9]|[12][0-9]|3[01]|last|workdays)$/))
    .max(33)
    .optional(),
  generalMonthDays: z
    .array(z.string().regex(/^([1-9]|[12][0-9]|3[01]|last|workdays)$/))
    .max(33)
    .optional(),
  requirePhoto: z.boolean().optional(),
  // 2026-09-04: кто убирает / кто проверяет помещение. Порядок = приоритет.
  cleanerUserIds: z.array(z.string().min(1)).max(30).optional(),
  /** «Кто заполняет» по QR помещения; пусто — все. */
  fillerUserIds: z.array(z.string().min(1)).max(200).optional(),
  verifierUserIds: z.array(z.string().min(1)).max(30).optional(),
  // 2026-09-04: нормы климата (единый справочник помещений). null —
  // нормы не заданы.
  climateNorms: z
    .object({
      temperature: ClimateMetricSchema,
      humidity: ClimateMetricSchema,
    })
    .refine((v) => v.temperature.enabled || v.humidity.enabled, {
      message: "Нужно оставить включённой хотя бы одну норму для помещения.",
    })
    .nullable()
    .optional(),
});

type Ctx = { params: Promise<{ id: string }> };

/** Дедуп с сохранением порядка (первый = основной). */
function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

/**
 * Все id принадлежат организации и активны. Паттерн из
 * api/settings/journal-responsibles/[code] — чужие/архивные id → 400.
 */
async function ensureOrgUsers(orgId: string, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const found = await db.user.findMany({
    where: { id: { in: ids }, organizationId: orgId, isActive: true, archivedAt: null },
    select: { id: true },
  });
  return found.length === ids.length;
}

/**
 * Уборщики работают на точке помещения (2026-11-01, «точка видит только
 * своё»): правило `worksAtBuilding` — без точек или только с удалёнными
 * точками — везде, офис — в офисе. Точки выключены — без проверки.
 */
async function cleanersWorkAtBuilding(orgId: string, ids: string[], buildingId: string): Promise<boolean> {
  if (ids.length === 0) return true;
  const orgBuildingIds = (await buildingTargets(orgId)).filter((target): target is string => Boolean(target));
  if (orgBuildingIds.length === 0) return true;
  const cleaners = await db.user.findMany({
    where: { id: { in: ids }, organizationId: orgId },
    select: { buildingIds: true },
  });
  return cleaners.every((cleaner) => worksAtBuilding(orgBuildingIds, cleaner.buildingIds, buildingId));
}

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);
  const { id } = await ctx.params;
  const previous = await db.room.findFirst({
    where: { id, building: { organizationId: orgId } },
    select: { id: true, name: true, buildingId: true, climateNorms: true },
  });
  if (!previous) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }
  // Руководитель точки правит только помещения своей точки (аудит точек, 2026-11-01).
  const outOfScope = objectPointResponse(auth.session.user, previous.buildingId);
  if (outOfScope) return outOfScope;

  let body: z.infer<typeof UpdateSchema>;
  try {
    body = UpdateSchema.parse(await request.json());
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message ?? "Bad input" },
        { status: 400 }
      );
    }
    throw err;
  }

  // Нормализуем scope в единый формат ScopeStep[] (с валидацией label
  // и опциональным requirePhoto). Принятый input может быть смешанный:
  // часть string-ов (legacy), часть объектов — parseScopeSteps это
  // унифицирует.
  const cleanScopeSteps = (
    arr: Array<string | { label: string; requirePhoto?: boolean }> | undefined,
  ): ScopeStep[] | undefined =>
    arr === undefined ? undefined : parseScopeSteps(arr).slice(0, 50);

  // Для checklist-sync нужны только labels (ChecklistItem не хранит
  // requirePhoto — это атрибут pipeline, не самого пункта).
  const labelsOnly = (steps: ScopeStep[] | undefined): string[] | undefined =>
    steps === undefined ? undefined : steps.map((s) => s.label);

  const nextCurrentScope = cleanScopeSteps(body.currentScope);
  const nextGeneralScope = cleanScopeSteps(body.generalScope);

  // Перенос в другой объект: объект организации, в правах руководителя точки,
  // без одноимённого помещения там.
  const targetBuildingId =
    body.buildingId !== undefined && body.buildingId !== previous.buildingId ? body.buildingId : null;
  if (targetBuildingId) {
    const target = await db.building.findFirst({
      where: { id: targetBuildingId, organizationId: orgId },
      select: { id: true, name: true },
    });
    if (!target) {
      return NextResponse.json({ error: "Объект не найден" }, { status: 400 });
    }
    const targetOutOfScope = objectPointResponse(auth.session.user, target.id);
    if (targetOutOfScope) return targetOutOfScope;
    const clash = await db.room.findFirst({
      where: { buildingId: target.id, name: { equals: (body.name ?? previous.name).trim(), mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) {
      return NextResponse.json(
        { error: `В объекте «${target.name}» уже есть помещение «${(body.name ?? previous.name).trim()}»` },
        { status: 409 },
      );
    }
  }
  const roomBuildingId = targetBuildingId ?? previous.buildingId;

  const nextCleanerIds =
    body.cleanerUserIds !== undefined ? uniqueIds(body.cleanerUserIds) : undefined;
  const nextVerifierIds =
    body.verifierUserIds !== undefined ? uniqueIds(body.verifierUserIds) : undefined;
  const nextFillerIds =
    body.fillerUserIds !== undefined ? uniqueIds(body.fillerUserIds) : undefined;
  const idsToCheck = uniqueIds([...(nextCleanerIds ?? []), ...(nextVerifierIds ?? []), ...(nextFillerIds ?? [])]);
  if (!(await ensureOrgUsers(orgId, idsToCheck))) {
    return NextResponse.json(
      { error: "Некоторые сотрудники не принадлежат организации или в архиве" },
      { status: 400 },
    );
  }
  if (nextCleanerIds && !(await cleanersWorkAtBuilding(orgId, nextCleanerIds, roomBuildingId))) {
    return NextResponse.json(
      { error: "Уборщик работает на другой точке — выберите сотрудника этой точки" },
      { status: 400 },
    );
  }

  // Cleaning unification 2026-05-08: при изменении scope — синкаем
  // JournalChecklistItem'ы (TF task-fill подтягивает оттуда чек-лист).
  // Делаем ДО update Room чтобы не оставлять рассинхрона если sync упадёт.
  if (nextCurrentScope !== undefined || nextGeneralScope !== undefined) {
    await syncRoomChecklistItems({
      organizationId: orgId,
      roomId: id,
      currentScope: labelsOnly(nextCurrentScope),
      generalScope: labelsOnly(nextGeneralScope),
      createdByUserId: auth.session.user.id,
    });
  }

  const updated = await db.room.update({
    where: { id },
    data: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(targetBuildingId ? { buildingId: targetBuildingId } : {}),
      ...(body.kind !== undefined ? { kind: body.kind } : {}),
      ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
      ...(body.detergent !== undefined
        ? { detergent: body.detergent ?? "" }
        : {}),
      ...(nextCurrentScope !== undefined
        ? { currentScope: nextCurrentScope }
        : {}),
      ...(nextGeneralScope !== undefined
        ? { generalScope: nextGeneralScope }
        : {}),
      ...(body.currentDays !== undefined
        ? { currentDays: body.currentDays }
        : {}),
      ...(body.generalDays !== undefined
        ? { generalDays: body.generalDays }
        : {}),
      ...(body.currentScheduleType !== undefined
        ? { currentScheduleType: body.currentScheduleType }
        : {}),
      ...(body.generalScheduleType !== undefined
        ? { generalScheduleType: body.generalScheduleType }
        : {}),
      ...(body.currentMonthDays !== undefined
        ? { currentMonthDays: [...new Set(body.currentMonthDays)] }
        : {}),
      ...(body.generalMonthDays !== undefined
        ? { generalMonthDays: [...new Set(body.generalMonthDays)] }
        : {}),
      ...(body.requirePhoto !== undefined
        ? { requirePhoto: body.requirePhoto }
        : {}),
      ...(nextCleanerIds !== undefined ? { cleanerUserIds: nextCleanerIds } : {}),
      ...(nextVerifierIds !== undefined ? { verifierUserIds: nextVerifierIds } : {}),
      ...(nextFillerIds !== undefined ? { fillerUserIds: nextFillerIds } : {}),
      ...(body.climateNorms !== undefined
        ? // «Климат выключен» — пустое значение БД, не JSON null (`seed-climate-rooms-2026-12.ts`).
          { climateNorms: body.climateNorms === null ? Prisma.DbNull : body.climateNorms }
        : {}),
    },
  });

  // «Контролировать климат» включили или выключили — помещение появляется
  // в действующем журнале климата своего объекта (или уходит из него, если
  // замеров нет). Раньше тумблер писал только нормы, и помещение в журнал не
  // попадало (владелец, 2026-11-23). Сбой синхронизации не ломает сохранение.
  if (body.climateNorms !== undefined) {
    const wasControlled = normalizeClimateRoomNorms(previous.climateNorms) !== null;
    const nowControlled = body.climateNorms !== null;
    if (wasControlled !== nowControlled) {
      await syncRoomClimateDocuments({ organizationId: orgId, roomId: id }).catch((error) => {
        console.error("[rooms] climate journal sync failed", error);
      });
    }
  }

  // Зеркальная Area (legacy split: Area — оборудование/записи, Room —
  // журналы). Переименование помещения раньше не доходило до Area, и
  // связь по имени рвалась. С 2026-10-17 — только цех этой точки (или без
  // точки: он получает точку), одноимённый цех другой точки не трогаем.
  if (targetBuildingId) {
    // Переехало помещение — его цех с оборудованием туда же; журналы старого
    // объекта теряют его строки (без записей), журнал климата нового — получает.
    await moveRoomMirrorArea({
      organizationId: orgId,
      fromBuildingId: previous.buildingId,
      toBuildingId: targetBuildingId,
      previousName: previous.name,
      nextName: updated.name,
    }).catch((error) => console.warn("[rooms] mirror area move failed", error));
    await Promise.all([
      syncUvDocumentPoints(orgId),
      syncPointDocumentRows(orgId),
      syncRoomClimateDocuments({ organizationId: orgId, roomId: id }),
    ]).catch((error) => console.error("[rooms] journals sync after move failed", error));
  } else if (body.name !== undefined && body.name !== previous.name) {
    await renameRoomMirrorArea({
      organizationId: orgId,
      buildingId: previous.buildingId,
      previousName: previous.name,
      nextName: body.name,
    }).catch(() => {
      /* best-effort: сбой зеркала не должен ломать PATCH */
    });
  }
  return NextResponse.json({ room: updated });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);
  const { id } = await ctx.params;
  const room = await db.room.findFirst({
    where: { id, building: { organizationId: orgId } },
    select: { id: true, name: true, buildingId: true },
  });
  if (!room) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }
  const outOfScope = objectPointResponse(auth.session.user, room.buildingId);
  if (outOfScope) return outOfScope;
  // В корзину на 30 дней. Зеркальный цех удаляется, только если к нему
  // ничего не привязано (оборудование, записи журналов) — иначе остаётся.
  const [trashId] = await trashRooms({ organizationId: orgId, roomIds: [id], actorId: auth.session.user.id ?? null });
  return NextResponse.json({ ok: true, trashId });
}
