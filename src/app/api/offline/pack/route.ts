import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { buildOfflinePack, buildOfflinePackFor } from "@/lib/offline/pack.server";
import { kioskOfflineVoucher } from "@/lib/offline/voucher.server";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/offline/pack — data the device keeps to work with no network
 * (people, journals, forms, objects, a month of row values). Session — the
 * active organization of the session; a linked shared tablet without
 * a session (2026-12-15) — its organization and point.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  try {
    let pack;
    if (session) {
      pack = await buildOfflinePack(session);
    } else {
      const voucher = await kioskOfflineVoucher();
      if (!voucher) return NextResponse.json({ error: "Нужно войти в кабинет" }, { status: 401 });
      pack = await buildOfflinePackFor({
        organizationId: voucher.organizationId,
        activeBuildingId: voucher.buildingId,
        user: { id: voucher.userId, name: voucher.userName },
      });
    }
    if (!pack) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
    return NextResponse.json(pack, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[offline-pack] build failed", error);
    return NextResponse.json({ error: "Не удалось собрать данные для работы без связи" }, { status: 500 });
  }
}
