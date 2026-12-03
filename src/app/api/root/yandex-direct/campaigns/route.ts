import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { campaignCommandSchema, listLiveCampaigns, manageLiveCampaign } from "@/lib/direct-campaign-management";
import { callDirectManagement } from "@/lib/direct-campaign-management.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
function failure(error: unknown) {
  const code = error instanceof Error ? error.message : "service_failed";
  const known = ["direct_missing", "direct_rejected", "confirmation_required", "invalid", "stale", "not_found", "unsupported"];
  return NextResponse.json({ error: known.includes(code) ? code : "service_failed" }, { status: code === "direct_missing" ? 503 : 409, headers });
}
export async function GET(request: Request) {
  await requireRoot();
  const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return failure(new Error("invalid"));
  try { return NextResponse.json(await listLiveCampaigns(callDirectManagement, offset), { headers }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  const session = await requireRoot();
  if (!session.user.isRoot) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  const parsed = campaignCommandSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure(new Error("invalid"));
  try {
    // Record intent before the external write so a lost response leaves an audit trail.
    await recordAuditLog({ session, request, organizationId: process.env.PLATFORM_ORG_ID || "platform",
      action: `direct.${parsed.data.action}.requested`, entity: "DirectCampaign", entityId: String(parsed.data.id), details: parsed.data });
    await manageLiveCampaign(callDirectManagement, parsed.data);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) { return failure(error); }
}
