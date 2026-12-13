import { NextResponse } from "next/server";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { buildingInScope } from "@/lib/point-scope";
import {
  TIMESHEET_MAX_BYTES,
  downloadGoogleSheet,
  parseTimesheetWorkbook,
  type TimesheetPreview,
} from "@/lib/timesheet-import";
import {
  buildStaffIndex,
  matchStaffName,
  subdivisionKey,
  suggestBuildingForSubdivision,
} from "@/lib/timesheet-match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(errorCode: string, error: string, status = 400) {
  return NextResponse.json({ error, errorCode }, { status });
}

/**
 * POST /api/staff/timesheet/preview — разбор табеля без записи (2026-12-13).
 *
 * multipart/form-data `file` (.xlsx) или JSON `{ url }` — ссылка на открытую
 * Google Таблицу. Ответ: месяцы со строками и подбором людей, подразделения
 * с предложенными объектами, сотрудники и объекты для выбора, месяцы, за
 * которые табель уже загружен.
 */
export async function POST(request: Request) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);

  let buffer: Uint8Array;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
    const url = typeof body?.url === "string" ? body.url : "";
    const download = await downloadGoogleSheet(url);
    if (!download.ok) {
      const messages = {
        badUrl: "Нужна ссылка на Google Таблицу",
        notPublic: "Таблица закрыта — откройте доступ по ссылке",
        unavailable: "Не удалось скачать таблицу",
        tooLarge: "Таблица больше 10 МБ",
      } as const;
      return fail(download.code, messages[download.code], download.code === "tooLarge" ? 413 : 400);
    }
    buffer = download.buffer;
  } else {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return fail("noFile", "Файл не приложен");
    if (file.size > TIMESHEET_MAX_BYTES) return fail("tooLarge", "Файл больше 10 МБ", 413);
    buffer = new Uint8Array(await file.arrayBuffer());
  }

  let parsed;
  try {
    parsed = await parseTimesheetWorkbook(buffer);
  } catch {
    return fail("badFile", "Не удалось прочитать файл. Нужен .xlsx");
  }
  if (parsed.months.length === 0) {
    return fail("noTimesheet", "В файле нет листа с табелем (шапка «ФИО» и дни месяца)");
  }

  const [staff, buildings, shiftDates] = await Promise.all([
    db.user.findMany({
      where: { organizationId: orgId, ...ORG_ROSTER_WHERE },
      select: { id: true, name: true, positionTitle: true, buildingIds: true },
      orderBy: { name: "asc" },
    }),
    db.building.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, kind: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    db.staffShift.findMany({
      where: { organizationId: orgId },
      select: { date: true },
      distinct: ["date"],
    }),
  ]);

  const index = buildStaffIndex(staff);
  const visibleBuildings = buildings.filter((building) => buildingInScope(session.user, building.id));
  const subdivisions = new Map<string, TimesheetPreview["subdivisions"][number]>();
  const months: TimesheetPreview["months"] = parsed.months.map((month) => ({
    ...month,
    rows: month.rows.map((row) => {
      const key = subdivisionKey(row.subdivision);
      const known = subdivisions.get(key);
      if (known) known.rows += 1;
      else
        subdivisions.set(key, {
          key,
          name: row.subdivision,
          rows: 1,
          suggestedBuildingId: suggestBuildingForSubdivision(row.subdivision, visibleBuildings),
        });
      return { ...row, match: matchStaffName(row.name, index) };
    }),
  }));

  const preview: TimesheetPreview = {
    months,
    warnings: parsed.warnings,
    subdivisions: [...subdivisions.values()],
    staff: staff.map((person) => ({
      id: person.id,
      name: person.name,
      positionTitle: person.positionTitle ?? null,
      buildingIds: person.buildingIds,
    })),
    buildings: visibleBuildings,
    existingMonths: [...new Set(shiftDates.map((row) => row.date.toISOString().slice(0, 7)))].sort(),
  };
  return NextResponse.json(preview);
}
