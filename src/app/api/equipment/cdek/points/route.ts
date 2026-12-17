import { NextResponse } from "next/server";

import { requireApiAuth } from "@/lib/auth-helpers";
import { cdekConfigured, cdekDeliveryPoints } from "@/lib/cdek.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/equipment/cdek/points?city=44 — пункты выдачи СДЭК в городе. */
export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!(await cdekConfigured())) return NextResponse.json({ configured: false, points: [] });
  const city = Number(new URL(request.url).searchParams.get("city"));
  if (!Number.isInteger(city) || city <= 0) return NextResponse.json({ error: "Не указан город" }, { status: 400 });
  try {
    return NextResponse.json({ configured: true, points: await cdekDeliveryPoints(city) });
  } catch (error) {
    console.error("[cdek] points failed", error);
    return NextResponse.json({ configured: true, points: [], error: "СДЭК не ответил" }, { status: 502 });
  }
}
