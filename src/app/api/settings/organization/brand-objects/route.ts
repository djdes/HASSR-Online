import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";
import { copyPointBrand, resetPointBrands } from "@/lib/point-brand.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Brand style of several objects at once (2026-12-13).
 *   { action: "copy", from, to: [ids] } — «Применить к другим объектам»: the own style of
 *     `from` replaces the own style of each target (each gets its own copy of the files) → { changed }.
 *   { action: "reset", ids: [ids] } — «Сделать у всех как здесь» / «Сделать как у всех»:
 *     the objects drop their own style and follow the organization → { changed }.
 * Only this organization's objects, never the office. Rights — the «Администратор» tier (`canAdministerOrganization`), not a point manager.
 */

const Id = z.string().min(1).max(64);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("copy"), from: Id, to: z.array(Id).min(1).max(500) }),
  z.object({ action: z.literal("reset"), ids: z.array(Id).min(1).max(500) }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!canAdministerOrganization(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  // Company-wide (the proxy blocks /api/settings/organization for a point manager too).
  if (isPointScoped(auth.session.user)) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  const organizationId = getActiveOrgId(auth.session);
  const body = parsed.data;

  if (body.action === "copy") {
    const changed = await copyPointBrand(organizationId, body.from, body.to);
    if (changed.length === 0) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    await recordAuditLog({
      request,
      session: auth.session,
      organizationId,
      action: "building.brand.copy",
      entity: "Building",
      entityId: body.from,
      details: { to: changed },
    });
    return NextResponse.json({ changed: changed.length });
  }

  const changed = await resetPointBrands(organizationId, body.ids);
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId,
    action: "building.brand.reset",
    entity: "Organization",
    entityId: organizationId,
    details: { count: changed },
  });
  return NextResponse.json({ changed });
}
