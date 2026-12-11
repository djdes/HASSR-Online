import type { NextRequest } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { relativeRedirect } from "@/lib/relative-redirect";
import { consumeYoutubeOAuth, finishYoutubeOAuth, youtubeReturnUrl } from "@/lib/weekly-video/youtube.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — callback Google: проверяет одноразовый state, меняет code на токены (PKCE), возвращает на вкладку «Видео». */
export async function GET(request: NextRequest) {
  await requireRoot();
  const params = request.nextUrl.searchParams;
  try {
    if (params.get("error")) {
      await consumeYoutubeOAuth(params.get("state") ?? "").catch(() => undefined);
      throw new Error("Подключение отменено.");
    }
    const code = params.get("code");
    const verifier = await consumeYoutubeOAuth(params.get("state") ?? "");
    if (!code) throw new Error("Подключение отменено или истекло. Попробуйте ещё раз.");
    await finishYoutubeOAuth(code, verifier);
    return relativeRedirect(youtubeReturnUrl({ connected: true }));
  } catch (error) {
    return relativeRedirect(youtubeReturnUrl({ error: error instanceof Error ? error.message : "Ошибка подключения" }));
  }
}
