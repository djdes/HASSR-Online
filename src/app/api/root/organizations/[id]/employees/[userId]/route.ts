import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { checkUserActivation } from "@/lib/billing.server";
import { forgetSessionVersions } from "@/lib/session-version";
import { normalizePhone } from "@/lib/phone";
import { toCanonicalUserRole, USER_ROLE_VALUES } from "@/lib/user-roles";
import { tryAutolinkTasksflowByPhone } from "@/lib/tasksflow-autolink";
import { performOffboarding } from "@/lib/offboarding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; userId: string }> };
const Body = z.strictObject({
  name: z.string().trim().min(2).max(200),
  phone: z.string().trim().max(40).nullable(),
  contactEmail: z.union([z.email().max(200), z.literal("")]).nullable(),
  role: z.enum(USER_ROLE_VALUES),
  jobPositionId: z.string().min(1).max(64).nullable(),
  isActive: z.boolean(),
});

const error = (code: string, status = 400) => NextResponse.json({ error: code }, { status });

export async function GET(_request: Request, { params }: Context) {
  await requireSuperRoot();
  const { id, userId } = await params;
  const user = await db.user.findFirst({
    where: { id: userId, organizationId: id, isRoot: false },
    select: { id: true, name: true, phone: true, contactEmail: true, role: true, jobPositionId: true, isActive: true, archivedAt: true },
  });
  if (!user) return error("notFound", 404);
  const positions = await db.jobPosition.findMany({
    where: { organizationId: id },
    select: { id: true, name: true },
    orderBy: { sortOrder: "asc" },
  });
  return NextResponse.json({ user: { ...user, role: toCanonicalUserRole(user.role) }, positions });
}

export async function PUT(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id, userId } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("invalid");
  const body = parsed.data;
  const phone = body.phone ? normalizePhone(body.phone) : null;
  if (body.phone && !phone) return error("phone");
  const user = await db.user.findFirst({
    where: { id: userId, organizationId: id, isRoot: false },
    select: { id: true, name: true, role: true, isActive: true, archivedAt: true, phone: true, contactEmail: true, jobPositionId: true, positionTitle: true },
  });
  if (!user) return error("notFound", 404);
  if (user.archivedAt) return error("archived");
  const roleChanged = body.role !== toCanonicalUserRole(user.role);
  if (userId === session.user.id && (roleChanged || !body.isActive)) return error("self");
  const owner = await db.account.findUnique({ where: { ownerUserId: userId }, select: { id: true } });
  // Владелец аккаунта — всегда руководитель («Администратор», 2026-12-18).
  if (owner && (toCanonicalUserRole(body.role) !== "manager" || !body.isActive)) return error("owner");
  const position = body.jobPositionId ? await db.jobPosition.findFirst({
    where: { id: body.jobPositionId, organizationId: id }, select: { id: true, name: true },
  }) : null;
  if (body.jobPositionId && !position) return error("position");
  if (body.isActive && !user.isActive) {
    const seats = await checkUserActivation(userId, { source: "root.employee.activate" });
    if (!seats.ok) return error("seats", 402);
  }
  const accessChanged = roleChanged || body.isActive !== user.isActive;
  // Keep the legacy free-text position until the position selection actually changes.
  const positionTitle = body.jobPositionId === user.jobPositionId ? user.positionTitle : position?.name ?? null;
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId, organizationId: id, isRoot: false },
      data: {
        name: body.name, phone, contactEmail: body.contactEmail || null,
        role: body.role, isActive: body.isActive, jobPositionId: body.jobPositionId, positionTitle,
        // Роль задана напрямую — явная «Роль» больше не действует (2026-12-18).
        ...(roleChanged ? { permissionPreset: null } : {}),
        ...(accessChanged ? { sessionVersion: { increment: 1 } } : {}),
      },
    });
    await tx.auditLog.create({ data: {
      organizationId: id, userId: session.user.id, userName: session.user.name,
      action: "root.employee.update", entity: "user", entityId: userId,
      details: { before: { ...user, archivedAt: null }, after: { ...body, phone, positionTitle } },
    } });
  });
  if (accessChanged) forgetSessionVersions([userId]);
  if (user.isActive && !body.isActive) {
    performOffboarding({ userId, organizationId: id, actorId: session.user.id, actorName: session.user.name ?? null })
      .catch((err) => console.error("[root.employee] offboarding failed", err));
  }
  if (phone && phone !== user.phone) {
    tryAutolinkTasksflowByPhone({ weSetupUserId: userId, organizationId: id, phone, name: body.name })
      .catch((err) => console.error("[root.employee] phone autolink failed", err));
  }
  return NextResponse.json({ ok: true });
}
