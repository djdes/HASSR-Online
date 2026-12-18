import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { cdekWebhookToken } from "@/lib/equipment-settings.server";
import { handleCdekWebhook } from "@/lib/equipment-shipments.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/cdek?token=… — вебхук СДЭК ORDER_STATUS (2026-12-18).
 *
 * Тело не подписано, поэтому ему не верим: по `uuid` перечитываем заказ из
 * API СДЭК и применяем статус оттуда. Токен в адресе отсекает чужие вызовы.
 * Отвечаем 200 даже на незнакомый заказ — иначе СДЭК будет повторять.
 */
export async function POST(request: Request) {
  const expected = await cdekWebhookToken();
  const given = new URL(request.url).searchParams.get("token") ?? "";
  if (!expected || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { type?: string; uuid?: string; attributes?: { uuid?: string } } | null;
  const uuid = body?.uuid ?? body?.attributes?.uuid;
  if (body?.type !== "ORDER_STATUS" || typeof uuid !== "string" || !/^[0-9a-f-]{20,64}$/i.test(uuid)) {
    return NextResponse.json({ ok: true, skipped: true });
  }
  try {
    const known = await handleCdekWebhook(uuid);
    return NextResponse.json({ ok: true, known });
  } catch (error) {
    console.error("[cdek] webhook failed", uuid, error);
    // 500 — СДЭК повторит позже; крон тоже подхватит.
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
