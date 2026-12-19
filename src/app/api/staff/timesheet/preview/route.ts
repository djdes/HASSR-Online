import { withDirectory } from "@/lib/imports/directory";
import { NextResponse } from "next/server";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { duplicates } from "@/lib/imports/matching";
import { normalizeName } from "@/lib/hr1c/plan";
import { decisions } from "@/lib/imports/matching.server";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { buildingInScope,isPointScoped,staffScopeWhere } from "@/lib/point-scope";
import { decryptSecret } from "@/lib/integration-crypto";
import type { IikoStoredCredentials } from "@/lib/supply/connections";
import { createIikoClient, IikoError } from "@/lib/supply/iiko";
import { iikoAttendanceToTimesheet } from "@/lib/supply/iiko-attendance";
import { assertPublicServerUrl, UnsafeUrlError } from "@/lib/supply/safe-url";
import {
  TIMESHEET_MAX_BYTES,
  downloadGoogleSheet,
  parseTimesheetWorkbook,
  type ParsedTimesheet,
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
 * Google Таблицу, или JSON `{ iiko: { from, to } }` — явки с сервера iiko
 * за период (2026-12-15). Табель-сетка и «Явки» (строка на явку) — оба. Ответ: месяцы со строками и подбором людей, подразделения
 * с предложенными объектами, сотрудники и объекты для выбора, месяцы, за
 * которые табель уже загружен.
 */
export async function POST(request: Request) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);

  let buffer: Uint8Array | null = null;
  let uncertain=new Set<string>();
  let fromIiko: ParsedTimesheet | null = null;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as { url?: unknown; iiko?: { from?: unknown; to?: unknown } } | null;
    if (body?.iiko) {
      if(isPointScoped(session.user)) return fail("forbidden","Только для руководителя организации",403);
      const loaded = await loadIikoAttendance(orgId, body.iiko.from, body.iiko.to);
      if (!loaded.ok) return fail(loaded.code, loaded.error);
      fromIiko = loaded.parsed;
      uncertain=loaded.uncertain;
    }
    const url = typeof body?.url === "string" ? body.url : "";
    const download = fromIiko ? null : await downloadGoogleSheet(url);
    if (download && !download.ok) {
      const messages = {
        badUrl: "Нужна ссылка на Google Таблицу",
        notPublic: "Таблица закрыта — откройте доступ по ссылке",
        unavailable: "Не удалось скачать таблицу",
        tooLarge: "Таблица больше 10 МБ",
      } as const;
      return fail(download.code, messages[download.code], download.code === "tooLarge" ? 413 : 400);
    }
    if (download) buffer = download.buffer;
  } else {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return fail("noFile", "Файл не приложен");
    if (file.size > TIMESHEET_MAX_BYTES) return fail("tooLarge", "Файл больше 10 МБ", 413);
    buffer = new Uint8Array(await file.arrayBuffer());
  }

  let parsed: ParsedTimesheet;
  if (fromIiko) {
    parsed = fromIiko;
    if (parsed.months.length === 0) return fail("iikoEmpty", "В iiko нет явок за этот период");
  } else {
    try {
      parsed = await parseTimesheetWorkbook(buffer ?? new Uint8Array());
    } catch {
      return fail("badFile", "Не удалось прочитать файл. Нужен .xlsx");
    }
  }
  if (parsed.months.length === 0) {
    return fail("noTimesheet", "В файле нет листа с табелем (шапка «ФИО» и дни месяца)");
  }

  const [staff, buildings, shiftDates] = await Promise.all([
    db.user.findMany({
      where: { organizationId: orgId, ...ORG_ROSTER_WHERE, ...staffScopeWhere(session.user) },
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
  const links=fromIiko?await db.hrEmployeeLink.findMany({where:{organizationId:orgId,externalId:{startsWith:"iiko:"}},select:{userId:true,externalId:true}}):[];
  const manual=fromIiko?await decisions(orgId,"staff"):{};
  const byRef=new Map(links.map(l=>[l.externalId,l.userId]));
  const available=new Set(staff.map(u=>u.id));
  const names=new Map<string,Set<string>>();
  for(const month of parsed.months)for(const row of month.rows)if(row.employeeRef){
    const refs=names.get(row.name)??new Set<string>();
    refs.add(row.employeeRef);names.set(row.name,refs);
  }
  const visibleBuildings = buildings.filter((building) => buildingInScope(session.user, building.id));
  const subdivisions = new Map<string, TimesheetPreview["subdivisions"][number]>();
  const months: TimesheetPreview["months"] = parsed.months.map((month) => ({
    ...month,
    rows: month.rows.filter(row=>!row.employeeRef||manual[row.employeeRef]!=="-").map((row) => {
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
      const linked=row.employeeRef?byRef.get(row.employeeRef):undefined;
      if(linked&&available.has(linked))return {...row,match:{status:"exact" as const,userId:linked,candidateIds:[linked]}};
      if(linked||uncertain.has(row.employeeRef??"")||(names.get(row.name)?.size??0)>1)return {...row,match:{status:"none" as const,userId:null,candidateIds:[]}};
      const match=matchStaffName(row.name,index);
      if(fromIiko&&match.userId&&links.some(l=>l.userId===match.userId))return {...row,match:{status:"none" as const,userId:null,candidateIds:[]}};
      return { ...row, match };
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

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_IIKO_DAYS = 62;

/** Явки с сервера iiko за период: вход, сотрудники, должности, подразделения, явки — и выход. */
async function loadIikoAttendance(
  organizationId: string,
  rawFrom: unknown,
  rawTo: unknown,
): Promise<{ ok: true; uncertain:Set<string>; parsed: ParsedTimesheet } | { ok: false; code: string; error: string }> {
  const from = typeof rawFrom === "string" && DAY.test(rawFrom) ? rawFrom : null;
  const to = typeof rawTo === "string" && DAY.test(rawTo) ? rawTo : null;
  if (!from || !to || from > to) return { ok: false, code: "iikoPeriod", error: "Укажите период: с какого по какое число" };
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_IIKO_DAYS) {
    return { ok: false, code: "iikoPeriod", error: "Период не длиннее двух месяцев" };
  }
  const row = await db.supplyConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider: "iiko" } },
    select: { credentialsEnc: true },
  });
  if (!row) return { ok: false, code: "iikoNotConnected", error: "iiko не подключён — Настройки → Подключения → iiko" };
  try {
    const creds = JSON.parse(decryptSecret(row.credentialsEnc)) as IikoStoredCredentials;
    const serverUrl = await assertPublicServerUrl(creds.serverUrl);
    const data = await createIikoClient({ ...creds, serverUrl }).withSession(async (s) => {
      const iiko=withDirectory(s,organizationId,row.credentialsEnc);
      return {
      // По очереди: одна сессия iiko — один запрос за раз.
      attendances: await iiko.attendance(from, to),
      employees: await iiko.employees(),
      roles: await iiko.roles(),
      departments: await iiko.departments(),
    };});
    const repeated=duplicates(data.employees);
    const uncertain=new Set(data.employees.filter(e=>e.deleted||repeated.has(normalizeName(e.name))).map(e=>"iiko:"+e.id));
    return { ok: true, uncertain, parsed: iikoAttendanceToTimesheet({ ...data, from, to }) };
  } catch (error) {
    if (error instanceof IikoError || error instanceof UnsafeUrlError) {
      return { ok: false, code: "iikoFailed", error: error.message };
    }
    throw error;
  }
}
