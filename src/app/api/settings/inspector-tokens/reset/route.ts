import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { inspectorTokenVisible } from "@/lib/inspector-point";
import { resolveInspectorIssuePointForSession } from "@/lib/inspector-point.server";
import { resetOrgInspectorQr } from "@/lib/inspector-qr-service";
import { parsePointScope } from "@/lib/point-scope";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/settings/inspector-tokens/reset — «Пересоздать QR» на странице
 * «К вам пришла проверка»: отзывает все действующие ссылки и QR
 * проверяющих объекта из шапки (как у самого QR на странице) и выпускает
 * новый. Старый QR и открытые по нему порталы перестают работать сразу.
 */
export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasFullWorkspaceAccess(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const organizationId = getActiveOrgId(session);
  const point = await resolveInspectorIssuePointForSession(session, organizationId, undefined);
  if (!point.ok) return NextResponse.json({ error: point.error }, { status: point.status });
  if (!inspectorTokenVisible(parsePointScope(session.user.pointScope), point.buildingId)) {
    return NextResponse.json({ error: "Нет доступа к этому объекту" }, { status: 403 });
  }

  const result = await resetOrgInspectorQr(organizationId, session.user.id, point.buildingId);
  await recordAuditLog({
    request,
    session,
    organizationId,
    action: "settings.inspector_qr.reset",
    entity: "InspectorToken",
    entityId: result.id,
    details: { buildingId: point.buildingId, revoked: result.revoked },
  });
  return NextResponse.json({ ok: true, id: result.id, revoked: result.revoked });
}
