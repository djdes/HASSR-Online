import { NextResponse } from "next/server";

import { requireApiAuth } from "@/lib/auth-helpers";
import { deliveryPeriodFor } from "@/lib/equipment-shipments.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/equipment/cdek/period?city=44&mode=pvz — срок доставки СДЭК, рабочих дней. */
export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const params = new URL(request.url).searchParams;
  const city = Number(params.get("city"));
  const mode = params.get("mode") === "door" ? "door" : "pvz";
  if (!Number.isInteger(city) || city <= 0) return NextResponse.json({ period: null });
  try {
    return NextResponse.json({ period: await deliveryPeriodFor(city, mode) });
  } catch (error) {
    console.error("[cdek] period failed", error);
    return NextResponse.json({ period: null });
  }
}
