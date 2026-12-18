import { NextResponse } from "next/server";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { staffOutOfScopeResponse } from "@/lib/point-scope.server";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { checkUserActivation, seatLimitResponse } from "@/lib/billing.server";
import { staffTargetRefusal } from "@/lib/staff-target-guard.server";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);

  const row = await db.staffDismissal.findFirst({
    where: { id, user: { organizationId: orgId } },
    select: { id: true, userId: true },
  });
  if (!row) {
    return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });
  }
  const outOfScope = await staffOutOfScopeResponse(session, row.userId);
  if (outOfScope) return outOfScope;
  // Вернуть уволенного — как уволить: руководителя возвращает только
  // руководитель (ревью ролей 2026-12-17).
  const rankRefusal = await staffTargetRefusal(session, row.userId, "deactivate");
  if (rankRefusal) return rankRefusal;
  // Снятие увольнения возвращает сотрудника в работу — это место в
  // тарифе. Проверяем до записи, иначе запись увольнения исчезла бы.
  const seats = await checkUserActivation(row.userId, { source: "staff.dismissal.undo" });
  if (!seats.ok) return seatLimitResponse(seats);

  // Remove the dismissal AND unarchive the user.
  await db.$transaction([
    db.staffDismissal.delete({ where: { id: row.id } }),
    db.user.update({
      where: { id: row.userId },
      data: { archivedAt: null, isActive: true },
    }),
  ]);
  return NextResponse.json({ ok: true });
}
