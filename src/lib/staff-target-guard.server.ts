import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import {
  STAFF_TARGET_ERRORS,
  decideStaffTargetAction,
  type StaffTargetActionKind,
  type StaffTargetFacts,
} from "@/lib/staff-target-guard";

/**
 * Факты о сотруднике для `decideStaffTargetAction`: роль, ROOT, галка
 * настроек и владелец ли аккаунта. Сотрудника нет в организации — null.
 * Общие для карточки сотрудника на сайте и приглашений в MAX.
 */
export async function loadStaffTargetFacts(
  organizationId: string,
  targetId: string
): Promise<StaffTargetFacts | null> {
  const target = await db.user.findFirst({
    where: { id: targetId, organizationId },
    select: { id: true, role: true, isRoot: true, canManageSettings: true },
  });
  if (!target) return null;
  const owned = await db.account.findUnique({ where: { ownerUserId: target.id }, select: { id: true } });
  return {
    id: target.id,
    role: target.role,
    isRoot: target.isRoot === true,
    canManageSettings: target.canManageSettings === true,
    isAccountOwner: owned !== null,
  };
}

/**
 * Ответ 403, если действующему нельзя так поступать с сотрудником
 * (`decideStaffTargetAction`); иначе null. Сотрудника нет в активной
 * организации — тоже null: «не найден» отвечает сам маршрут.
 */
export async function staffTargetRefusal(
  session: Session,
  targetId: string,
  kind: StaffTargetActionKind
): Promise<NextResponse | null> {
  const facts = await loadStaffTargetFacts(getActiveOrgId(session), targetId);
  if (!facts) return null;
  const refusal = decideStaffTargetAction(session.user, facts, kind);
  if (!refusal) return null;
  return NextResponse.json({ error: STAFF_TARGET_ERRORS[refusal], code: `staff_target_${refusal}` }, { status: 403 });
}
