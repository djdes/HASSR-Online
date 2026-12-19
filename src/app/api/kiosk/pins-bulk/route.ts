import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canManageWorkspace } from "@/lib/role-access";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { generateEmployeeQrPin, setEmployeeQrPin } from "@/lib/qr-fill-actor";
import { staffScopeWhere } from "@/lib/point-scope";
import { loadStaffTargetFactsMany } from "@/lib/staff-target-guard.server";
import { pinsBulkTargets } from "@/lib/staff-targets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/kiosk/pins-bulk — выдать ПИН всем сотрудникам без кода.
 *
 * Чтобы на общем планшете сразу могли подписывать все, а руководителю
 * осталось раздать коды. Возвращает список {name, pin} один раз.
 *
 * ПИН — право «вход» по человеку (этап 3, P3-R22): руководителю его выдаёт
 * только тот, кто выдаёт руководителя, владельцу аккаунта — только он сам;
 * наблюдателю и контроль-группе ПИН не нужен (через QR они не пишут).
 * Таких пропускаем и возвращаем, сколько пропустили (`skipped`).
 */
export async function POST() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!canManageWorkspace(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);

  const users = await db.user.findMany({
    // Руководитель точки выдаёт ПИН только людям своих точек (аудит точек, 2026-11-01).
    where: { organizationId: orgId, ...ORG_ROSTER_WHERE, qrPinHash: null, ...staffScopeWhere(auth.session.user) },
    select: { id: true, name: true, role: true, isRoot: true, canManageSettings: true, permissionPreset: true },
    orderBy: { name: "asc" },
  });
  const { targets, skipped } = pinsBulkTargets(auth.session.user, users, await loadStaffTargetFactsMany(users));

  const issued: Array<{ userId: string; name: string; pin: string }> = [];
  for (const user of targets) {
    const pin = generateEmployeeQrPin();
    const error = await setEmployeeQrPin(user.id, pin);
    if (!error) issued.push({ userId: user.id, name: user.name, pin });
  }

  return NextResponse.json({ ok: true, issued, skipped });
}
