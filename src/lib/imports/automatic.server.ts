import type { SupplyConnection } from "@prisma/client";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { runHrSync } from "@/lib/hr1c/sync.server";
import { iikoEmployeesToHr } from "@/lib/supply/iiko-staff";
import { iikoAttendanceToTimesheet } from "@/lib/supply/iiko-attendance";
import type { IikoSession } from "@/lib/supply/iiko";
import { readIikoStorePoints } from "@/lib/supply/supply-points";
import { decisions } from "./matching.server";
import { replaceSelected, shiftKey } from "./history.server";
import { mergeAttendanceShift } from "@/lib/attendance-journal";

export async function automaticPeople(
  session: IikoSession,
  connection: SupplyConnection,
  feed: "staff" | "attendance",
  from: string,
  to: string,
) {
  const { organizationId } = connection;
  const employees = await session.employees(),
    roles = await session.roles();
  const links = await db.hrEmployeeLink.findMany({
    where: { organizationId, externalId: { startsWith: "iiko:" } },
    select: { userId: true, externalId: true },
  });
  const manual=await decisions(organizationId,"staff");
  const linked = new Map(links.map((l) => [l.externalId, l.userId]));
  if (feed === "staff") {
    const positions = await db.jobPosition.findMany({ where: { organizationId }, select: { id: true, name: true } });
    const input = iikoEmployeesToHr(employees, roles, positions);
    const safe = input.employees.filter((e) => linked.has(e.externalId) && !e.archived && !e.dismissedAt);
    const review = input.employees.filter(e=>manual[e.externalId]!=="-").filter((e) =>
      e.archived ? linked.has(e.externalId) : !linked.has(e.externalId),
    ).length;
    return runHrSync({
      organizationId,
      employees: safe,roster:input.employees,
      mode: "apply",
      defaultPositionId: null,
      source: "iiko",
      updatesOnly: true,
      pendingReview: review,
    });
  }
  const departments = await session.departments();
  const attendances = await session.attendance(from, to);
  const users = await db.user.findMany({
    where: { organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true, buildingIds: true },
  });
  const sites = await db.building.findMany({
    where: { organizationId, kind: { not: "office" } },
    select: { id: true, name: true },
  });
  const storePoints = readIikoStorePoints(connection.storePoints);
  const userById = new Map(users.map((u) => [u.id, u]));
  const groups = new Map<string, typeof attendances>();
  for (const a of attendances) {
    const group = groups.get(a.employeeId) ?? [];
    group.push(a);
    groups.set(a.employeeId, group);
  }
  const people = new Map(employees.map((e) => [e.id, e]));
  const shifts = new Map<string, Parameters<typeof replaceSelected>[2][number]>();
  let review = 0;
  for (const [id, group] of groups) {
    if(manual["iiko:"+id]==="-")continue;
    const employee = people.get(id);
    const user = userById.get(linked.get("iiko:" + id) ?? "");
    const relevant = group.filter((a) => a.dateFrom.slice(0, 10) >= from && a.dateFrom.slice(0, 10) <= to);
    if (!relevant.length) continue;
    if (!employee || employee.deleted || !user) {
      review++;
      continue;
    }
    const parsed = iikoAttendanceToTimesheet({
      employees: [employee],
      roles,
      departments,
      attendances: relevant,
      from,
      to,
    });
    for (const month of parsed.months)
      for (const row of month.rows) {
        const department = row.subdivision?.trim().toLowerCase();
        const mapped = new Set(
          storePoints.stores
            .filter((s) => department && s.department?.trim().toLowerCase() === department)
            .map((s) => storePoints.map[s.id])
            .filter(Boolean),
        );
        const matches = sites.filter((s) =>
          mapped.size ? mapped.size === 1 && mapped.has(s.id) : s.name.trim().toLowerCase() === department,
        );
        const own = sites.filter((s) => user?.buildingIds.includes(s.id));
        const site = matches.length === 1 ? matches[0] : !row.subdivision && own.length === 1 ? own[0] : null;
        if (mapped.has("skip") || (sites.length && !site) || (site && own.length && !user.buildingIds.includes(site.id))) {
          review++;
          continue;
        }
        for (const [day, hours] of Object.entries(row.days)) {
          // Открытая явка (ещё без ухода, часов нет) — тоже смена: по ней
          // «Журналы по явкам» отмечают вышедшего на смену (2026-12-19).
          if ((hours !== null && (hours <= 0 || hours > 24)) || !month.year || !month.month) {
            review++;
            continue;
          }
          const date = new Date(Date.UTC(month.year, month.month - 1, Number(day)));
          const base = {
            organizationId,
            userId: user.id,
            buildingId: site?.id ?? null,
            date,
            source: "iiko-auto",
          };
          const key = shiftKey({ ...base, hours });
          const previous = shifts.get(key);
          const merged = mergeAttendanceShift(
            previous ? { hours: previous.hours, positions: previous.positions ?? [], startTime: previous.startTime ?? null } : null,
            { hours, position: row.position, startTime: row.starts?.[day] ?? null },
          );
          shifts.set(key, { ...base, hours: merged.hours, positions: merged.positions, startTime: merged.startTime });
        }
      }
  }
  return db.$transaction((tx) => replaceSelected(tx, organizationId, [...shifts.values()], null, feed, review), {
    isolationLevel: "Serializable",
    timeout: 30000,
  });
}
