import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { VIP_KIT_ITEMS } from "@/lib/vip-kit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({
  kind: z.enum(VIP_KIT_ITEMS as unknown as [string, ...string[]]),
  /** Серийные номера: по одному в строке, через запятую или пробел. */
  serials: z.string().max(20_000),
  model: z.string().trim().max(120).optional().or(z.literal("")),
});

/** POST /api/root/equipment/devices — приход на склад: пачка серийных номеров одной позиции. */
export async function POST(request: Request) {
  await requireRoot();
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  const serials = [...new Set(parsed.data.serials.split(/[\s,;]+/).map((value) => value.trim()).filter((value) => value.length >= 3 && value.length <= 80))];
  if (serials.length === 0) return NextResponse.json({ error: "Введите серийные номера" }, { status: 400 });
  if (serials.length > 500) return NextResponse.json({ error: "Не больше 500 за раз" }, { status: 400 });
  const existing = await db.kitDevice.findMany({ where: { serial: { in: serials } }, select: { serial: true } });
  const taken = new Set(existing.map((row) => row.serial));
  const fresh = serials.filter((serial) => !taken.has(serial));
  if (fresh.length > 0) {
    await db.kitDevice.createMany({
      data: fresh.map((serial) => ({ kind: parsed.data.kind, serial, model: parsed.data.model || null, status: "stock" })),
      skipDuplicates: true,
    });
  }
  return NextResponse.json({ ok: true, added: fresh.length, duplicates: [...taken] });
}
