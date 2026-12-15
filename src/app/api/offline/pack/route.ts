import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { kioskOfflinePack } from "@/lib/offline/kiosk-pack";
import { buildOfflinePack, buildOfflinePackFor } from "@/lib/offline/pack.server";
import { kioskOfflineVoucher } from "@/lib/offline/voucher.server";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/offline/pack — data the device keeps to work with no network
 * (people, journals, forms, objects, a month of row values). Session — the
 * active organization of the session; a linked shared tablet (2026-12-15) —
 * its organization, only its objects, marked `kiosk`. The tablet keeps its
 * own data also while someone is signed in on it with a PIN: the person's
 * pack (all objects, no mark) must not replace the tablet's.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  try {
    let pack;
    const voucher = !session || session.user.kioskDeviceId ? await kioskOfflineVoucher() : null;
    if (voucher) {
      const built = await buildOfflinePackFor({
        organizationId: voucher.organizationId,
        activeBuildingId: voucher.buildingId,
        user: { id: voucher.userId, name: voucher.userName },
      });
      // Планшет объекта без связи работает только со своими объектами
      // (владелец, 2026-12-15): чужие точки, их журналы и оборудование не
      // скачиваются; у планшета всей организации — всё. Названия объектов —
      // для шапки экрана без связи, как у экрана со связью (`/api/kiosk/roster`).
      const named = voucher.buildingIds.length
        ? await db.building.findMany({
            where: { id: { in: voucher.buildingIds }, organizationId: voucher.organizationId },
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            select: { name: true },
          })
        : [];
      pack = built
        ? kioskOfflinePack(built, { label: voucher.deviceLabel ?? "", pointIds: voucher.buildingIds, pointNames: named.map((building) => building.name) })
        : null;
    } else if (session) {
      pack = await buildOfflinePack(session);
    } else {
      return NextResponse.json({ error: "Нужно войти в кабинет" }, { status: 401 });
    }
    if (!pack) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
    return NextResponse.json(pack, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[offline-pack] build failed", error);
    return NextResponse.json({ error: "Не удалось собрать данные для работы без связи" }, { status: 500 });
  }
}
