import { rejectJournalAutomation } from "@/lib/journal-controls.server";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { NOT_AUTO_SEEDED } from "@/lib/journal-entry-filters";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { HYGIENE_V2_NO_COPY_MESSAGE, readHygieneFormVersion } from "@/lib/hygiene-v2";
import { isHygieneEntryCopyable } from "@/lib/hygiene-admission";
import { COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE } from "@/lib/cold-equipment-document";
import {
  SENSOR_AUTOFILL_LOCKED_CODE,
  SENSOR_AUTOFILL_LOCKED_MESSAGE,
} from "@/lib/cold-sensor-autofill";
import { isColdSensorAutoFillEnabled } from "@/lib/cold-sensor-autofill.server";
import { READING_PHOTOS_KEY } from "@/lib/reading-photos";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { orgLockedResponse } from "@/lib/org-trial.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * «Скопировать вчерашнее» — for JournalDocumentEntry-based daily
 * journals (hygiene, health_check, cold_equipment_control,
 * cleaning_ventilation_checklist, climate_control, uv_lamp_runtime,
 * fryer_oil…) clone every yesterday row into today in one shot.
 *
 *   POST /api/journal-documents/<id>/copy-yesterday
 *   Body: { overwrite?: boolean }   // default false
 *
 * Behaviour:
 *   - Finds all entries where `date == yesterday (UTC-midnight)` in this
 *     document.
 *   - For each, upserts today's row with the same `data` blob.
 *   - If `overwrite === false` (default) and today's row already has
 *     data, it is KEPT — only missing rows are filled. This matches the
 *     «если значения не изменились» spirit: don't clobber fresh input.
 *   - If `overwrite === true`, today's rows are overwritten with
 *     yesterday's data. The UI should get a confirm dialog for that.
 *
 * Returns: { copied, kept, yesterdayKey, todayKey }
 */

type Body = { overwrite?: boolean };

function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
}

function toPrismaJsonValue(
  value: unknown
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

/** Сырые данные записи холодильников без `statuses` (остальное — как было). */
function withoutColdStatusesRaw(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data) || !("statuses" in data)) return data;
  const next = { ...(data as Record<string, unknown>) };
  delete next.statuses;
  return next;
}

/**
 * Без фото замеров (холодильники, склады): снимок — доказательство
 * вчерашнего показания, рядом с сегодняшним числом он был бы подлогом.
 */
function withoutReadingPhotosRaw(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data) || !(READING_PHOTOS_KEY in data)) return data;
  const next = { ...(data as Record<string, unknown>) };
  delete next[READING_PHOTOS_KEY];
  return next;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (
    !hasFullWorkspaceAccess({
      role: session.user.role,
      isRoot: session.user.isRoot,
    })
  ) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as Body;
  const overwrite = Boolean(body?.overwrite);

  const organizationId = getActiveOrgId(session);
  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(organizationId);
  if (locked) return locked;
  const blocked = await rejectJournalAutomation(organizationId, "copyYesterday");
  if (blocked) return blocked;
  const doc = await db.journalDocument.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      status: true,
      organizationId: true,
      buildingId: true,
      dateFrom: true,
      dateTo: true,
      config: true,
      template: { select: { code: true } },
    },
  });
  if (!doc || doc.organizationId !== organizationId || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }
  if (doc.status === "closed") {
    return NextResponse.json({ error: "Документ закрыт" }, { status: 400 });
  }
  if (
    doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE &&
    (await isColdSensorAutoFillEnabled(doc.organizationId))
  ) {
    return NextResponse.json(
      { error: SENSOR_AUTOFILL_LOCKED_MESSAGE, code: SENSOR_AUTOFILL_LOCKED_CODE },
      { status: 403 }
    );
  }
  // Гигиена по форме Приложения №1: подпись — личная отметка сотрудника
  // по QR, вчерашнюю на сегодня не переносим.
  if (doc.template?.code === "hygiene" && readHygieneFormVersion(doc.config) === 2) {
    return NextResponse.json({ error: HYGIENE_V2_NO_COPY_MESSAGE }, { status: 400 });
  }

  const now = new Date();
  const today = utcDayStart(now);
  const yesterday = new Date(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const todayEnd = new Date(today);
  todayEnd.setUTCDate(todayEnd.getUTCDate() + 1);

  // Sanity: today must be within the document's period.
  if (today < doc.dateFrom || today >= (() => {
    const end = new Date(doc.dateTo);
    end.setUTCHours(0, 0, 0, 0);
    end.setUTCDate(end.getUTCDate() + 1);
    return end;
  })()) {
    return NextResponse.json(
      { error: "Сегодня не попадает в период документа" },
      { status: 400 }
    );
  }

  // Из «вчера» исключаем _autoSeeded плейсхолдеры — иначе copy-yesterday
  // склонировал бы пустые болванки как сегодняшнее «заполнение». Из
  // «сегодня» — исключаем чтобы не считать seeded как «занятый день».
  const [yesterdayEntries, todayEntries] = await Promise.all([
    db.journalDocumentEntry.findMany({
      where: { documentId, date: yesterday, ...NOT_AUTO_SEEDED },
      select: { employeeId: true, data: true },
    }),
    db.journalDocumentEntry.findMany({
      where: { documentId, date: today, ...NOT_AUTO_SEEDED },
      select: { employeeId: true },
    }),
  ]);

  if (yesterdayEntries.length === 0) {
    return NextResponse.json(
      {
        copied: 0,
        kept: todayEntries.length,
        yesterdayKey: yesterday.toISOString().slice(0, 10),
        todayKey: today.toISOString().slice(0, 10),
        message: "Вчера записей не было — копировать нечего.",
      },
      { status: 200 }
    );
  }

  const todayFilledEmployeeIds = new Set(
    todayEntries.map((e) => e.employeeId)
  );

  // Гигиена: подпись сотрудника и допуск ответственного — отметка своего
  // дня. Перенесённые на сегодня, они дали бы «Допущен» без сегодняшнего
  // ответа о здоровье (пожелание РПН) — такие строки не копируем.
  const hygieneFormVersion = readHygieneFormVersion(doc.config);
  let copied = 0;
  let kept = 0;
  let signed = 0;
  for (const entry of yesterdayEntries) {
    if (doc.template?.code === "hygiene" && !isHygieneEntryCopyable(entry.data, hygieneFormVersion)) {
      signed += 1;
      continue;
    }
    // Холодильники: «обсл»/«рем» — событие вчерашнего дня, сегодня замер снимают заново.
    // Фото замеров тоже не копируем — ни у холодильников, ни у складов.
    const data = withoutReadingPhotosRaw(
      doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE ? withoutColdStatusesRaw(entry.data) : entry.data
    );
    const alreadyHasToday = todayFilledEmployeeIds.has(entry.employeeId);
    if (alreadyHasToday && !overwrite) {
      kept += 1;
      continue;
    }
    await db.journalDocumentEntry.upsert({
      where: {
        documentId_employeeId_date: {
          documentId,
          employeeId: entry.employeeId,
          date: today,
        },
      },
      create: {
        documentId,
        employeeId: entry.employeeId,
        date: today,
        data: toPrismaJsonValue(data),
      },
      update: {
        data: toPrismaJsonValue(data),
      },
    });
    copied += 1;
  }

  return NextResponse.json({
    copied,
    kept,
    ...(signed > 0 ? { skippedSigned: signed } : {}),
    yesterdayKey: yesterday.toISOString().slice(0, 10),
    todayKey: today.toISOString().slice(0, 10),
  });
}
