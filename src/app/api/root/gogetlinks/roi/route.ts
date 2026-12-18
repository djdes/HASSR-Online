import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { loadGglRoiReport } from "@/lib/seo/gogetlinks-roi.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/root/gogetlinks/roi — «Отдача» купленных ссылок по целевым
 * страницам: ссылки, траты, позиции Topvisor до/после. Только чтение.
 */
export async function GET() {
  await requireRoot();
  try {
    return NextResponse.json(await loadGglRoiReport());
  } catch (error) {
    console.error("[gogetlinks/roi] failed", error);
    return NextResponse.json({ error: "Не удалось собрать отдачу ссылок" }, { status: 500 });
  }
}
