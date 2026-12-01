import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { campaignSchema } from "@/lib/smm/campaign";
import { createCampaign } from "@/lib/smm/campaign.server";
import { upcomingOccasions } from "@/lib/weekly-issue/occasions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  await requireRoot();
  const query = new URL(request.url).searchParams;
  const page = Math.max(1, Math.min(10000, Number(query.get("page")) || 1));
  const [campaigns, total] = await Promise.all([db.smmCampaign.findMany({ orderBy: { createdAt: "desc" }, skip: (page - 1) * 20, take: 20 }), db.smmCampaign.count()]);
  const today = new Date(Date.now() + 10_800_000).toISOString().slice(0, 10);
  return NextResponse.json({ campaigns, total, page, occasions: upcomingOccasions(today, 90) });
}
export async function POST(request: Request) {
  const session = await requireRoot();
  try { const input = campaignSchema.parse(await request.json()); return NextResponse.json(await createCampaign(input, session.user.id)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Ошибка кампании" }, { status: 400 }); }
}
