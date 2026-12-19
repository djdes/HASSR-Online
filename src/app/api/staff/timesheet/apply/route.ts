import { replaceSelected } from "@/lib/imports/history.server";
import { mergeAttendanceShift } from "@/lib/attendance-journal";
import { fillStaffJournalsFromAttendance } from "@/lib/attendance-journal-fill.server";
import { canManageWorkspace } from "@/lib/role-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";

import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { buildingInScope, staffScopeWhere, isPointScoped, mergeScopedBuildingIds } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";
import { createStaffMember } from "@/lib/staff-create";
import { createJobPosition } from "@/lib/job-position-create";
import { matchJobPositions } from "@/lib/job-position-match";
import {
  daysInMonth,
  monthKeyOf,
  personKey,
  resolveRowBuildingId,
  subdivisionKey,
} from "@/lib/timesheet-match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rowSchema = z.object({
  name: z.string().trim().min(1).max(200),
  subdivision: z.string().max(200).nullable().optional(),
  position: z.string().trim().max(200).optional(),
  /** Сотрудник организации; null — строка не сопоставлена. */
  userId: z.string().min(1).nullable(),
  /** Завести нового сотрудника по этой строке. */
  create: z.boolean().optional(),
  /** День месяца → часы (null — без часов). */
  days: z.record(z.string().regex(/^\d{1,2}$/), z.number().min(0).max(48).nullable()),
  /** Выгрузка явок: день месяца → «ЧЧ:ММ» прихода. */
  starts: z.record(z.string().regex(/^\d{1,2}$/), z.string().regex(/^\d{2}:\d{2}$/)).optional(),
});

const applySchema = z.object({
  feed: z.enum(["attendance","xlsx","sheets"]).default("xlsx"),
  months: z
    .array(
      z.object({
        year: z.number().int().min(2000).max(2100),
        month: z.number().int().min(1).max(12),
        /** Явки за часть месяца (13–15 число): заменяем смены только в этих днях. */
        fromDay: z.number().int().min(1).max(31).nullish(),
        toDay: z.number().int().min(1).max(31).nullish(),
        rows: z.array(rowSchema).max(3000),
      }),
    )
    .min(1)
    .max(24),
  /** Ключ подразделения (`subdivisionKey`) → объект; null — по месту сотрудника. */
  subdivisions: z.record(z.string(), z.string().min(1).nullable()).optional(),
  /** Завести всех несопоставленных людей. */
  createMissing: z.boolean().optional(),
});

type ApplyError = { name: string; code: string; error?: string };

const MANAGEMENT_POSITION = /^(директор|управляющ|шеф|су-шеф|заведующ|руководител|технолог)/i;

function utcDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * POST /api/staff/timesheet/apply — записать табель (2026-12-13).
 *
 * Only replace selected person/site/day tuples.
 */
export async function POST(request: Request) {
  const session = await requireAuth();
  if (!canManageWorkspace(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);

  let input: z.infer<typeof applySchema>;
  try {
    input = applySchema.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
    }
    return NextResponse.json({ error: "Не удалось прочитать запрос" }, { status: 400 });
  }

  const monthKeys = input.months.map((month) => monthKeyOf(month.year, month.month));
  if (new Set(monthKeys).size !== monthKeys.length) {
    return NextResponse.json({ error: "Один месяц выбран дважды", errorCode: "duplicateMonth" }, { status: 400 });
  }

  const buildings = await db.building.findMany({
    where: { organizationId: orgId },
    select: { id: true, name: true, kind: true },
  });
  const buildingIds = new Set(buildings.map((building) => building.id));
  const mapping = new Map<string, string | null>();
  for (const [key, buildingId] of Object.entries(input.subdivisions ?? {})) {
    if (buildingId && !buildingIds.has(buildingId)) {
      return NextResponse.json({ error: "Объект не найден", errorCode: "unknownBuilding" }, { status: 400 });
    }
    mapping.set(key, buildingId);
  }
  const mappedBuilding = (subdivision: string | null | undefined) => mapping.get(subdivisionKey(subdivision)) ?? null;

  const requestedIds = [
    ...new Set(input.months.flatMap((month) => month.rows.map((row) => row.userId).filter((id): id is string => Boolean(id)))),
  ];
  const users = requestedIds.length
    ? await db.user.findMany({
        where: { organizationId: orgId, ...ORG_ROSTER_WHERE, ...staffScopeWhere(session.user), id: { in: requestedIds } },
        select: { id: true, buildingIds: true },
      })
    : [];
  const userById = new Map(users.map((user) => [user.id, user]));
  const errors: ApplyError[] = [];

  // Новые сотрудники: один человек на ФИО, даже если он в нескольких строках.
  type CreateGroup = { name: string; position: string; buildingIds: Set<string> };
  const toCreate = new Map<string, CreateGroup>();
  for (const month of input.months) {
    for (const row of month.rows) {
      if (row.userId || !(row.create || input.createMissing)) continue;
      const key = personKey(row.name);
      if (!key) continue;
      const group = toCreate.get(key) ?? { name: row.name, position: "", buildingIds: new Set<string>() };
      if (!group.position && row.position) group.position = row.position;
      const buildingId = mappedBuilding(row.subdivision);
      if (buildingId) group.buildingIds.add(buildingId);
      toCreate.set(key, group);
    }
  }
  const createdByKey = new Map<string, string>();
  if (toCreate.size > 0) {
    const positions = await db.jobPosition.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, categoryKey: true },
    });
    const positionIdByName = new Map<string, string>();
    for (const [key, group] of toCreate) {
      const positionName = group.position.trim();
      if (!positionName) {
        errors.push({ name: group.name, code: "noPosition" });
        continue;
      }
      let positionId = positionIdByName.get(positionName.toLowerCase()) ?? null;
      if (!positionId) {
        const [match] = matchJobPositions(
          [positionName],
          positions.filter((position) => position.categoryKey !== "commission"),
        );
        if (match?.positionId && match.confidence >= 0.9) positionId = match.positionId;
      }
      if (!positionId) {
        const categoryKey = MANAGEMENT_POSITION.test(positionName) ? "management" : "staff";
        const created = await createJobPosition(orgId, { name: positionName.slice(0, 120), categoryKey });
        if (created.ok) {
          positionId = created.position.id;
          positions.push({ id: created.position.id, name: created.position.name, categoryKey });
        } else {
          const existing = await db.jobPosition.findFirst({
            where: { organizationId: orgId, categoryKey, name: positionName.slice(0, 120) },
            select: { id: true },
          });
          positionId = existing?.id ?? null;
        }
      }
      if (!positionId) {
        errors.push({ name: group.name, code: "noPosition" });
        continue;
      }
      positionIdByName.set(positionName.toLowerCase(), positionId);
      const ownBuildings = isPointScoped(session.user)
        ? mergeScopedBuildingIds(session.user, [], [...group.buildingIds])
        : [...group.buildingIds];
      const result = await createStaffMember(orgId, {
        jobPositionId: positionId,
        fullName: group.name.slice(0, 200),
        buildingIds: ownBuildings,
        grantedBy: session.user,
      });
      if (!result.ok) {
        errors.push({ name: group.name, code: result.code ?? "createFailed", error: result.error });
        continue;
      }
      createdByKey.set(key, result.user.id);
      userById.set(result.user.id, { id: result.user.id, buildingIds: ownBuildings });
    }
  }

  // Смены: на человека, объект и день — одна запись (часы складываются).
  type ShiftRow = {
    organizationId: string;
    userId: string;
    buildingId: string | null;
    date: Date;
    hours: number | null;
    source: string;
    /** Должности и приход явок дня (выгрузка «Явки»), см. attendance-journal.ts. */
    positions: string[];
    startTime: string | null;
  };
  let skippedRows = 0;
  let outOfScopeRows = 0;
  let droppedDays = 0;
  const plans = input.months.map((month) => {
    const monthLast = daysInMonth(month.year, month.month);
    const firstDay = Math.min(month.fromDay ?? 1, monthLast);
    const lastDay = Math.max(Math.min(month.toDay ?? monthLast, monthLast), firstDay);
    const shifts = new Map<string, ShiftRow>();
    const people = new Set<string>();
    for (const row of month.rows) {
      const userId = row.userId ?? createdByKey.get(personKey(row.name)) ?? null;
      const user = userId ? userById.get(userId) : undefined;
      if (!userId || !user) {
        skippedRows += 1;
        continue;
      }
      const buildingId = resolveRowBuildingId({
        subdivisionBuildingId: mappedBuilding(row.subdivision),
        user,
        buildings,
      });
      if (isPointScoped(session.user) && !buildingInScope(session.user, buildingId)) {
        outOfScopeRows += 1;
        continue;
      }
      for (const [dayKey, hours] of Object.entries(row.days)) {
        const day = Number(dayKey);
        if (day < firstDay || day > lastDay) {
          droppedDays += 1;
          continue;
        }
        const key = `${userId}|${buildingId ?? ""}|${day}`;
        const existing = shifts.get(key);
        // Должность строки и приход (выгрузка «Явки») — для журналов по явкам.
        const merged = mergeAttendanceShift(existing, {
          hours,
          position: row.position ?? null,
          startTime: row.starts?.[dayKey] ?? null,
        });
        if (existing) {
          // Часы — как раньше: без потолка (лишнее отсекает проверка табеля).
          existing.hours = existing.hours === null && hours === null ? null : (existing.hours ?? 0) + (hours ?? 0);
          existing.positions = merged.positions;
          existing.startTime = merged.startTime;
        } else {
          shifts.set(key, {
            organizationId: orgId,
            userId,
            buildingId,
            date: utcDay(month.year, month.month, day),
            hours,
            source: "timesheet",
            positions: merged.positions,
            startTime: merged.startTime,
          });
        }
        people.add(userId);
      }
    }
    return { month, firstDay, lastDay, shifts: [...shifts.values()], people: people.size };
  });

  const results = await db.$transaction(async tx => {
    const all = plans.flatMap(plan=>plan.shifts);
    const changed = await replaceSelected(tx, orgId, all, session.user.id, input.feed, skippedRows + outOfScopeRows + errors.length);
    return { ...changed, months: plans.map(plan=>({
      year:plan.month.year, month:plan.month.month, people:plan.people,
      created:changed.inserted.filter(r=>r.date.getUTCFullYear()===plan.month.year && r.date.getUTCMonth()+1===plan.month.month).length,
      deleted:changed.previous.filter(r=>r.date.getUTCFullYear()===plan.month.year && r.date.getUTCMonth()+1===plan.month.month).length
    })) };
  }, {timeout:30000, isolationLevel:"Serializable"});

  const shiftsCreated = results.created;
  // «Журналы по явкам iiko»: загруженные явки сразу отмечают вышедших в
  // гигиене и журнале здоровья (вчера и сегодня). Сбой — не сбой загрузки.
  if (results.created > 0) {
    await fillStaffJournalsFromAttendance(orgId).catch((error) =>
      console.error("[timesheet-apply] attendance journals", error),
    );
  }
  await recordAuditLog({
    request,
    session,
    organizationId: orgId,
    action: "staff.timesheet-import",
    entity: "StaffShift",
    entityId: null,
    details: {
      months: results.months.map((item) => ({ ...item, key: monthKeyOf(item.year, item.month) })),
      shiftsCreated,
      createdUsers: createdByKey.size,
      skippedRows,
      outOfScopeRows,
      droppedDays,
      errorCount: errors.length,
    },
  });

  return NextResponse.json({
    ok: true,
    months: results.months,
    shiftsCreated,
    createdUsers: createdByKey.size,
    skippedRows,
    outOfScopeRows,
    droppedDays,
    errors,
  });
}
