import { NextResponse } from "next/server";

import { offlineDeviceLabel, parseOfflineHeartbeat } from "@/lib/offline/devices";
import { recordOfflineHeartbeat } from "@/lib/offline/devices.server";
import { resolveOfflineVoucher } from "@/lib/offline/voucher.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/offline/heartbeat — a device that works without network reports
 * itself while online: how fresh its data is, how many records wait and how
 * many were not accepted. The device is filed under the signed-in account
 * and its active organization, a linked shared tablet — under the manager
 * who linked it, with the tablet's name.
 */
export async function POST(request: Request) {
  const voucher = await resolveOfflineVoucher();
  if (!voucher) return NextResponse.json({ error: "Нужно войти в кабинет" }, { status: 401 });
  const heartbeat = parseOfflineHeartbeat(await request.json().catch(() => null));
  if (!heartbeat) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  const result = await recordOfflineHeartbeat({
    organizationId: voucher.organizationId,
    userId: voucher.userId,
    userName: voucher.userName,
    label: voucher.deviceLabel ? `Планшет «${voucher.deviceLabel}»` : offlineDeviceLabel(request.headers.get("user-agent")),
    heartbeat,
  });
  return NextResponse.json({ ok: true, ...result });
}
