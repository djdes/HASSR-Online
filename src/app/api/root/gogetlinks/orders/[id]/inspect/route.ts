import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { analyzeGglPlacement, GglPlacementError, inspectGglPlacement } from "@/lib/seo/gogetlinks-placement.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function inspect(request: Request, context: { params: Promise<{ id: string }> }, analyze: boolean) {
  await requireRoot();
  const { id } = await context.params;
  try {
    const report = analyze ? await analyzeGglPlacement(id) : await inspectGglPlacement(id,new URL(request.url).searchParams.get("refresh") === "1");
    return NextResponse.json({ report }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof GglPlacementError ? error.code : "inspection_failed" }, { status: error instanceof GglPlacementError ? error.status : 502 });
  }
}
export const GET = (request: Request, context: { params: Promise<{ id: string }> }) => inspect(request,context,false);
export const POST = (request: Request, context: { params: Promise<{ id: string }> }) => inspect(request,context,true);
