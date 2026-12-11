import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { buildVideoNow, loadWeeklyVideoView, saveVideoSettings } from "@/lib/weekly-video/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** GET /api/root/weekly-video — вид вкладки «Видео». */
export async function GET() {
  await requireRoot();
  return NextResponse.json(await loadWeeklyVideoView(), { headers: NO_STORE });
}

const patchSchema = z.object({ enabled: z.boolean() });

/** PATCH { enabled } — «Собирать каждую неделю». */
export async function PATCH(request: Request) {
  await requireRoot();
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  await saveVideoSettings({ enabled: parsed.data.enabled });
  return NextResponse.json(await loadWeeklyVideoView(), { headers: NO_STORE });
}

/** POST — «Собрать видео сейчас». */
export async function POST() {
  await requireRoot();
  try {
    const result = await buildVideoNow();
    return NextResponse.json({ ...result, view: await loadWeeklyVideoView() }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || "Не получилось" }, { status: 409 });
  }
}
