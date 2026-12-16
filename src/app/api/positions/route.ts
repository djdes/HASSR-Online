import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { computeStaffing, plannedHeadcountSchema } from "@/lib/staffing";
import { createJobPosition } from "@/lib/job-position-create";
import { POSITION_JOURNAL_CODES } from "@/lib/journal-access-catalog";
import { POSITION_JOURNALS_REQUIRED_ERROR, cleanJournalCodes } from "@/lib/position-journals";


const createSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Название должности слишком короткое")
    .max(120, "Слишком длинное название"),
  categoryKey: z.enum(["management", "staff", "commission"], {
    message: "Недопустимая категория",
  }),
  plannedHeadcount: plannedHeadcountSchema.optional(),
  /// Журналы должности; без поля — гигиенический и медкнижки (`position-journals.ts`).
  journalCodes: z.array(z.string()).max(300).optional(),
  /// «Автоматически выдавать доступ ко всем журналам, включая новые» (2026-12-16).
  journalsAuto: z.boolean().optional(),
});

function forbidden() {
  return NextResponse.json(
    { error: "Это действие доступно руководителю" },
    { status: 403 }
  );
}

/**
 * GET /api/positions — должности организации со штатной численностью:
 * у каждой `plannedHeadcount`, `occupied`, `vacancies`, `overstaffed`,
 * `staffingLabel` («занято N из M»); итоги — `totals`.
 */
export async function GET() {
  const session = await requireAuth();
  const orgId = getActiveOrgId(session);
  const [positions, members] = await Promise.all([
    db.jobPosition.findMany({
      where: { organizationId: orgId },
      orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        categoryKey: true,
        sortOrder: true,
        plannedHeadcount: true,
        _count: { select: { users: { where: { archivedAt: null } } } },
      },
    }),
    db.user.findMany({
      where: { organizationId: orgId, archivedAt: null, isActive: true, jobPositionId: { not: null } },
      select: { jobPositionId: true, isActive: true, archivedAt: true },
    }),
  ]);
  const staffing = computeStaffing(positions, members);
  return NextResponse.json({ positions: staffing.positions, totals: staffing.totals });
}

export async function POST(request: Request) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return forbidden();
  }
  const orgId = getActiveOrgId(session);

  let parsed;
  try {
    parsed = createSchema.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Некорректные данные" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Не удалось прочитать запрос" }, { status: 400 });
  }

  let journalCodes: string[] | undefined;
  if (parsed.journalCodes !== undefined) {
    const cleaned = cleanJournalCodes(parsed.journalCodes, POSITION_JOURNAL_CODES);
    if (!cleaned.ok) {
      return NextResponse.json({ error: `Журналы не найдены: ${cleaned.unknown.join(", ")}` }, { status: 400 });
    }
    journalCodes = cleaned.codes;
  }

  // Должность и её журналы — вместе: без журналов её не оставляем.
  const created = await db.$transaction((tx) =>
    createJobPosition(orgId, { ...parsed, journalCodes }, tx)
  );
  if (!created.ok && created.code === "journals-missing") {
    return NextResponse.json({ error: `Журналы не найдены: ${created.missing.join(", ")}` }, { status: 400 });
  }
  if (!created.ok && created.code === "journals-required") {
    return NextResponse.json({ error: POSITION_JOURNALS_REQUIRED_ERROR, code: "journals-required" }, { status: 400 });
  }
  if (!created.ok) {
    return NextResponse.json(
      { error: "Такая должность уже существует" },
      { status: 409 }
    );
  }
  const { position } = created;

  return NextResponse.json({
    position: { ...position, journalCodes: created.journalCodes, journalsAuto: created.journalsAuto },
  });
}
