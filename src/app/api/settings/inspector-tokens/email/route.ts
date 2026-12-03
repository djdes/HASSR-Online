import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { hasCapability } from "@/lib/permission-presets";
import { parsePointScope } from "@/lib/point-scope";
import { resolveLocale } from "@/i18n/locales";
import { createRateLimiter } from "@/lib/rate-limit";
import { sendInspectionQrEmail } from "@/lib/inspection-qr-email";
import { recordAuditLog } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const limiter = createRateLimiter({ tokensPerInterval: 3, intervalMs: 60_000 });
const schema = z.object({ tokenId: z.string().min(1).max(64), to: z.string().trim().email().max(254) });

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasFullWorkspaceAccess(session.user) && !hasCapability(session.user, "tasks.verify")) {
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ code: "BAD_REQUEST" }, { status: 400 });
  const organizationId = getActiveOrgId(session);
  if (!limiter.consume(`${organizationId}:${session.user.id}`)) {
    return NextResponse.json({ code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": "60" } });
  }
  const result = await sendInspectionQrEmail({ ...parsed.data, organizationId,
    pointScope: parsePointScope(session.user.pointScope),
    locale: resolveLocale({ authenticated: true, userLocale: session.user.locale }),
  });
  if (!result.ok) return NextResponse.json({ code: result.code }, { status: result.code === "NOT_FOUND" ? 404 : 502 });
  await recordAuditLog({ request, session, organizationId, action: "settings.inspector_qr.email",
    entity: "InspectorToken", entityId: parsed.data.tokenId, details: { to: parsed.data.to } });
  return NextResponse.json({ ok: true });
}
