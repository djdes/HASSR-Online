import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { CDEK_SETTING_KEYS, cdekCheckCredentials, readCdekSettingsState, resetCdekToken } from "@/lib/cdek.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ключи СДЭК для заказа оборудования ВИП. Только владелец / администратор
 * платформы (requireSuperRoot; в PLATFORM_RULES — gate superadmin).
 *
 * Секрет наружу не возвращается — только признак «задан». Пустой секрет при
 * сохранении = «не менять», иначе правка Client ID стирала бы секрет.
 * `check: true` — после сохранения получить токен и сказать, подходят ли ключи.
 */

const schema = z.object({
  clientId: z.string().trim().max(200).optional(),
  clientSecret: z.string().trim().max(300).optional(),
  apiUrl: z
    .string()
    .trim()
    .max(300)
    .refine((value) => value === "" || /^https:\/\/[^\s]+$/.test(value), "Адрес API должен начинаться с https://")
    .optional(),
  check: z.boolean().optional(),
});

async function put(key: string, value: string) {
  if (value === "") {
    await db.platformSetting.deleteMany({ where: { key } });
    return;
  }
  await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function GET() {
  await requireSuperRoot();
  return NextResponse.json(await readCdekSettingsState());
}

export async function POST(request: Request) {
  await requireSuperRoot();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  }
  const { clientId, clientSecret, apiUrl, check } = parsed.data;
  if (clientId !== undefined) await put(CDEK_SETTING_KEYS.clientId, clientId);
  if (clientSecret) await put(CDEK_SETTING_KEYS.clientSecret, clientSecret);
  if (apiUrl !== undefined) await put(CDEK_SETTING_KEYS.apiUrl, apiUrl);
  resetCdekToken();

  let checked: "ok" | "failed" | null = null;
  if (check) {
    try {
      await cdekCheckCredentials();
      checked = "ok";
    } catch (error) {
      console.error("[cdek] credentials check failed", error);
      checked = "failed";
    }
  }
  return NextResponse.json({ ok: true, checked, ...(await readCdekSettingsState()) });
}

/** DELETE — стереть ключи из БД (останутся только переменные окружения, если есть). */
export async function DELETE() {
  await requireSuperRoot();
  await db.platformSetting.deleteMany({ where: { key: { in: Object.values(CDEK_SETTING_KEYS) } } });
  resetCdekToken();
  return NextResponse.json({ ok: true, ...(await readCdekSettingsState()) });
}
