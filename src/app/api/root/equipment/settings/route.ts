import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { CdekError, cdekConfigured, cdekRegisterWebhook } from "@/lib/cdek.server";
import {
  cdekWebhookToken,
  normalizeOps,
  normalizeSender,
  readEquipmentSettings,
  readWebhookState,
  writeEquipmentSetting,
  writeWebhookState,
} from "@/lib/equipment-settings.server";
import { publicBaseUrl } from "@/lib/public-api/auth";
import { normalizeVipKitPrices } from "@/lib/vip-kit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Настройки оборудования ВИП (2026-12-18): цены, отправитель СДЭК,
 * переключатели, подписка на вебхук. Только владелец / администратор
 * платформы (PLATFORM_RULES: superadmin).
 */

export async function GET() {
  await requireSuperRoot();
  const [settings, webhook] = await Promise.all([readEquipmentSettings(), readWebhookState()]);
  return NextResponse.json({ ...settings, webhook });
}

const Schema = z.object({
  prices: z.unknown().optional(),
  sender: z.unknown().optional(),
  ops: z.unknown().optional(),
  action: z.literal("register-webhook").optional(),
});

export async function POST(request: Request) {
  await requireSuperRoot();
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  if (parsed.data.action === "register-webhook") {
    if (!(await cdekConfigured())) return NextResponse.json({ error: "Сначала введите ключи СДЭК" }, { status: 409 });
    const token = await cdekWebhookToken(true);
    const url = `${publicBaseUrl()}/api/webhooks/cdek?token=${token}`;
    try {
      await cdekRegisterWebhook(url);
      await writeWebhookState(url);
      return NextResponse.json({ ok: true, webhook: await readWebhookState() });
    } catch (error) {
      console.error("[cdek] webhook register failed", error);
      return NextResponse.json({ error: error instanceof CdekError ? error.message : "СДЭК недоступен" }, { status: 502 });
    }
  }
  if (parsed.data.prices !== undefined) await writeEquipmentSetting("prices", normalizeVipKitPrices(parsed.data.prices));
  if (parsed.data.sender !== undefined) await writeEquipmentSetting("sender", normalizeSender(parsed.data.sender));
  if (parsed.data.ops !== undefined) await writeEquipmentSetting("ops", normalizeOps(parsed.data.ops));
  const [settings, webhook] = await Promise.all([readEquipmentSettings(), readWebhookState()]);
  return NextResponse.json({ ok: true, ...settings, webhook });
}
