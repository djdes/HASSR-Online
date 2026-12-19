import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { STAFF_TARGET_ERRORS, type StaffTargetActionKind } from "@/lib/staff-target-guard";
import { loadStaffTargetFactsMany } from "@/lib/staff-target-guard.server";
import { firstStaffTargetRefusal } from "@/lib/staff-targets";

/**
 * Одно действие сразу над многими людьми (график выходных, этап 3, P3-R22):
 * ответ 403 для первого человека, которого действующему так менять нельзя
 * (как `staffTargetRefusal`); иначе null.
 */
export async function staffTargetsRefusal(
  session: Session,
  rows: readonly { id: string; role?: string | null; isRoot?: boolean | null; canManageSettings?: boolean | null }[],
  kind: StaffTargetActionKind,
): Promise<NextResponse | null> {
  const facts = await loadStaffTargetFactsMany(rows);
  const refusal = firstStaffTargetRefusal(session.user, [...facts.values()], kind);
  if (!refusal) return null;
  return NextResponse.json({ error: STAFF_TARGET_ERRORS[refusal], code: `staff_target_${refusal}` }, { status: 403 });
}
