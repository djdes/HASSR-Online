import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { advanceCampaign } from "@/lib/smm/campaign.server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await requireRoot(); const { id } = await context.params;
  const campaign = await db.smmCampaign.findUnique({ where: { id } });
  return NextResponse.json(campaign ?? { error: "Кампания не найдена" }, { status: campaign ? 200 : 404 });
}
export async function POST(request: Request, context: Context) {
  await requireRoot(); const { id } = await context.params;
  try { const body = await request.json().catch(() => ({})); return NextResponse.json(await advanceCampaign(id, body.retry === true)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Ошибка кампании" }, { status: 409 }); }
}
