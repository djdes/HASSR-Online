import { NextResponse } from "next/server";

import { requireApiAuth } from "@/lib/auth-helpers";
import { cdekConfigured, cdekSuggestCities } from "@/lib/cdek.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/equipment/cdek/cities?q=Каз — подсказка города СДЭК для заказа оборудования ВИП. */
export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!(await cdekConfigured())) return NextResponse.json({ configured: false, cities: [] });
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return NextResponse.json({ configured: true, cities: [] });
  try {
    return NextResponse.json({ configured: true, cities: await cdekSuggestCities(q.slice(0, 60)) });
  } catch (error) {
    console.error("[cdek] cities failed", error);
    return NextResponse.json({ configured: true, cities: [], error: "СДЭК не ответил" }, { status: 502 });
  }
}
