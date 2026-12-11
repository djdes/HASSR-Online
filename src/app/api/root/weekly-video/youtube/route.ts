import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { relativeRedirect } from "@/lib/relative-redirect";
import { hasEncryptionKey } from "@/lib/weekly-video/crypto.server";
import { beginYoutubeOAuth, disconnectYoutube, saveYoutubeClient, youtubeConnection, youtubeReturnUrl } from "@/lib/weekly-video/youtube.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_KEY = "Не задан VIDEO_ENCRYPTION_KEY: подключение YouTube недоступно.";

/** GET — начать OAuth: редирект на Google. */
export async function GET() {
  await requireRoot();
  if (!hasEncryptionKey()) return relativeRedirect(youtubeReturnUrl({ error: NO_KEY }));
  try {
    return NextResponse.redirect(await beginYoutubeOAuth());
  } catch (error) {
    return relativeRedirect(youtubeReturnUrl({ error: error instanceof Error ? error.message : "Ошибка подключения" }));
  }
}

const clientSchema = z.object({ clientId: z.string().trim().min(10).max(200), clientSecret: z.string().max(200).default("") });

/** POST — сохранить Client ID / Secret. */
export async function POST(request: Request) {
  await requireRoot();
  if (!hasEncryptionKey()) return NextResponse.json({ error: NO_KEY }, { status: 503 });
  const parsed = clientSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Укажите Client ID и Client Secret" }, { status: 400 });
  try {
    await saveYoutubeClient(parsed.data.clientId, parsed.data.clientSecret);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Не удалось сохранить" }, { status: 400 });
  }
  return NextResponse.json(await youtubeConnection(), { headers: { "Cache-Control": "no-store" } });
}

/** DELETE — отключить канал. */
export async function DELETE() {
  await requireRoot();
  await disconnectYoutube();
  return NextResponse.json(await youtubeConnection(), { headers: { "Cache-Control": "no-store" } });
}
