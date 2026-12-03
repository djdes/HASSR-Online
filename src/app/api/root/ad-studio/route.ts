import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { adDraftSchema } from "@/lib/ad-studio";
import { listAdStudio, createAdStudio, actAdStudio } from "@/lib/ad-studio.server";
import { recordAuditLog } from "@/lib/audit-log";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;
export async function GET() { await requireRoot(); return NextResponse.json(await listAdStudio(), { headers: { "Cache-Control": "no-store" } }); }
const command = z.object({ action: z.enum(["create","save","generate","image","poll","transfer","launch","reviewPost","rewritePost"]), id: z.string().uuid().optional(), version: z.number().int().positive().optional(), draft: adDraftSchema.optional(), confirm: z.boolean().optional() });
export async function POST(request: Request) {
  const session = await requireRoot();
  if (!session.user.isRoot) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const c = parsed.data;
  try {
    if (c.action === "create" && c.draft) {
      const record = await createAdStudio(c.draft);
      await recordAuditLog({ session, request, organizationId: process.env.PLATFORM_ORG_ID || "platform", action: "ad-studio.create", entity: "AdStudio", entityId: record.id });
      return NextResponse.json(record);
    }
    if (!c.id || !c.version) return NextResponse.json({ error: "invalid" }, { status: 400 });
    const record = await actAdStudio(c.id,c.version,c.action,c.draft,c.confirm);
    if(c.action !== "poll")await recordAuditLog({ session, request, organizationId: process.env.PLATFORM_ORG_ID || "platform", action: `ad-studio.${c.action}`, entity: "AdStudio", entityId: record.id, details: { status:record.status, error:record.error ?? null, campaignId:record.campaignId ?? null, weeklyBudget:record.draft.weeklyBudget, region:record.draft.region } });
    return NextResponse.json(record);
  } catch (error) {
    const code = error instanceof Error ? error.message : "service_failed";
    return NextResponse.json({ error: ["busy","stale","not_found"].includes(code) ? code : "service_failed" }, { status: 409 });
  }
}
