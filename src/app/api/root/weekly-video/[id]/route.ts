import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { editVideoFields, loadWeeklyVideoView, videoAction } from "@/lib/weekly-video/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const slideSchema = z.object({
  heading: z.string().optional(),
  body: z.string().optional(),
  bullets: z.array(z.string()).optional(),
  stat: z.string().optional(),
  say: z.string().optional(),
});
const fieldsSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  slides: z.array(slideSchema).optional(),
});

/** PATCH — название, описание, теги, тексты слайдов (только на просмотре). */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await ctx.params;
  const parsed = fieldsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  try {
    await editVideoFields(id, parsed.data);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || "Не получилось" }, { status: 409 });
  }
  return NextResponse.json(await loadWeeklyVideoView(), { headers: NO_STORE });
}

const actionSchema = z.object({ action: z.enum(["new-script", "rebuild", "cancel", "publish", "resume-youtube", "youtube-reupload", "retry-rutube"]) });

/** POST { action } — действия над выпуском. Публикует только явное нажатие root. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await ctx.params;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  try {
    await videoAction(id, parsed.data.action, session.user.id);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || "Не получилось" }, { status: 409 });
  }
  return NextResponse.json(await loadWeeklyVideoView(), { headers: NO_STORE });
}
