import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { BUILDING_OUT_OF_SCOPE_ERROR, buildingInScope } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";

/**
 * Дни, когда объект не работал (2026-12-13): санитарный день, праздник,
 * закрытие. Автозаполнение их пропускает (`staff-shifts.ts`), и пустой
 * день в журнале не выглядит пропуском.
 *
 * GET — дни объекта (по умолчанию последние 90 и ближайшие 90 дней);
 * POST `{ dateFrom, dateTo?, reason? }` — отметить день или период;
 * DELETE `?date=YYYY-MM-DD` — снять отметку.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_DAY = 86_400_000;
/** Не больше года за раз — защита от опечатки в годе. */
const MAX_RANGE_DAYS = 366;

const PostSchema = z.object({
  dateFrom: z.string().regex(ISO_DAY),
  dateTo: z.string().regex(ISO_DAY).optional(),
  reason: z.string().trim().max(200).optional().nullable(),
});

function utc(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

async function guard(ctx: Ctx) {
  const auth = await requireApiAuth();
  if (!auth.ok) return { response: auth.response } as const;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return { response: NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 }) } as const;
  }
  const orgId = getActiveOrgId(auth.session);
  const { id } = await ctx.params;
  const building = await db.building.findFirst({ where: { id, organizationId: orgId }, select: { id: true } });
  if (!building) return { response: NextResponse.json({ error: "Не найдено" }, { status: 404 }) } as const;
  if (!buildingInScope(auth.session.user, id)) {
    return { response: NextResponse.json({ error: BUILDING_OUT_OF_SCOPE_ERROR }, { status: 403 }) } as const;
  }
  return { auth, orgId, buildingId: id } as const;
}

export async function GET(request: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if ("response" in g) return g.response;
  const url = new URL(request.url);
  const now = Date.now();
  const from = ISO_DAY.test(url.searchParams.get("from") ?? "") ? utc(url.searchParams.get("from")!) : new Date(now - 90 * MS_DAY);
  const to = ISO_DAY.test(url.searchParams.get("to") ?? "") ? utc(url.searchParams.get("to")!) : new Date(now + 90 * MS_DAY);
  const days = await db.buildingClosedDay.findMany({
    where: { buildingId: g.buildingId, date: { gte: from, lte: to } },
    orderBy: { date: "asc" },
    select: { date: true, reason: true },
  });
  return NextResponse.json({
    days: days.map((day) => ({ date: day.date.toISOString().slice(0, 10), reason: day.reason })),
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if ("response" in g) return g.response;
  const parsed = PostSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Укажите дату" }, { status: 400 });
  const from = utc(parsed.data.dateFrom);
  const to = utc(parsed.data.dateTo ?? parsed.data.dateFrom);
  if (to < from) return NextResponse.json({ error: "Дата окончания раньше даты начала" }, { status: 400 });
  const count = Math.round((to.getTime() - from.getTime()) / MS_DAY) + 1;
  if (count > MAX_RANGE_DAYS) return NextResponse.json({ error: "Слишком длинный период" }, { status: 400 });
  const reason = parsed.data.reason?.trim() || null;
  const dates = Array.from({ length: count }, (_, i) => new Date(from.getTime() + i * MS_DAY));
  await db.$transaction(
    dates.map((date) =>
      db.buildingClosedDay.upsert({
        where: { buildingId_date: { buildingId: g.buildingId, date } },
        create: { buildingId: g.buildingId, date, reason, createdById: g.auth.session.user.id },
        update: { reason },
      })
    )
  );
  await recordAuditLog({
    request,
    session: g.auth.session,
    organizationId: g.orgId,
    action: "building.closed_days_add",
    entity: "Building",
    entityId: g.buildingId,
    details: { dateFrom: parsed.data.dateFrom, dateTo: parsed.data.dateTo ?? parsed.data.dateFrom, reason },
  });
  return NextResponse.json({ added: count });
}

export async function DELETE(request: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if ("response" in g) return g.response;
  const date = new URL(request.url).searchParams.get("date") ?? "";
  if (!ISO_DAY.test(date)) return NextResponse.json({ error: "Укажите дату" }, { status: 400 });
  const removed = await db.buildingClosedDay.deleteMany({ where: { buildingId: g.buildingId, date: utc(date) } });
  await recordAuditLog({
    request,
    session: g.auth.session,
    organizationId: g.orgId,
    action: "building.closed_days_remove",
    entity: "Building",
    entityId: g.buildingId,
    details: { date },
  });
  return NextResponse.json({ removed: removed.count });
}
