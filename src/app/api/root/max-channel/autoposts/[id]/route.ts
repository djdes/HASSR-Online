import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { cancelAutopost, editAutopost, loadAutopostViews, regenerateAutopost, regenerateAutopostImage } from "@/lib/channel-autopost/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["regenerate", "new-topic", "cancel"]) }),
  z.object({
    action: z.literal("edit"),
    text: z.string().trim().min(10).max(4000),
    buttonText: z.string().trim().max(64).nullish(),
    buttonUrl: z.union([z.literal(""), z.url()]).nullish(),
  }),
  z.object({
    action: z.literal("image"),
    imagePrompt: z.string().trim().max(2000).optional(),
    comment: z.string().trim().max(1000).optional(),
  }),
]);

/**
 * POST /api/root/max-channel/autoposts/<id> — `regenerate` (та же тема,
 * новые текст и фото), `new-topic` (другая тема), `cancel` (в этот день не
 * публиковать), `edit` (ручная правка текста и кнопки), `image` (новое фото
 * с пожеланием к промпту). Запланированные посты автопоста при этом снимаются.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  try {
    const body = parsed.data;
    if (body.action === "edit") {
      if (body.buttonUrl && !/^https?:\/\//i.test(body.buttonUrl)) throw new Error("Ссылка кнопки должна быть HTTP(S)");
      await editAutopost(id, { text: body.text, buttonText: body.buttonText || null, buttonUrl: body.buttonUrl || null });
    } else if (body.action === "image") await regenerateAutopostImage(id, { imagePrompt: body.imagePrompt, comment: body.comment });
    else if (body.action === "cancel") await cancelAutopost(id);
    else await regenerateAutopost(id, { newTopic: body.action === "new-topic" });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || "Не получилось" }, { status: 409 });
  }
  return NextResponse.json({ items: await loadAutopostViews() });
}
