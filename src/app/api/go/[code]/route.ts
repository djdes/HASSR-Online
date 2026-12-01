import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { withUtm } from "@/lib/max/channel-post";
import { relativeRedirect } from "@/lib/relative-redirect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Превью ссылок мессенджеров и поисковые боты — не переходы людей. */
const BOT_UA = /bot|crawler|spider|preview|telegram|whatsapp|vkshare|facebookexternalhit|slack|discord|curl|wget/i;

/**
 * GET /api/go/<код> — короткая ссылка кнопки поста в канале (A16): считает
 * переход (A28) и ведёт на адрес кнопки с UTM площадки.
 */
export async function GET(request: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  if (!/^[A-Za-z0-9]{4,16}$/.test(code)) return relativeRedirect("/");
  const post = await db.maxChannelPost.findUnique({
    where: { shortCode: code },
    select: { id: true, buttonUrl: true, campaign: true, channel: {select:{platform:true}} },
  });
  if (!post?.buttonUrl || !/^https?:\/\//i.test(post.buttonUrl)) return relativeRedirect("/");
  const source = post.channel.platform as "max" | "telegram" | "vk" | "instagram";
  if (!BOT_UA.test(request.headers.get("user-agent") ?? "")) {
    await db.$transaction([db.maxChannelPost.update({ where: { id: post.id }, data: { clicks: { increment: 1 } } }),db.smmClick.create({data:{postId:post.id}})]).catch(() => {});
  }
  const destination = new URL(withUtm(post.buttonUrl,post.campaign,source));
  if (["wesetup.ru","www.wesetup.ru"].includes(destination.hostname)) destination.searchParams.set("utm_content",post.id);
  // Адрес кнопки из базы (его задал root), не из запроса — абсолютный переход законен.
  return new NextResponse(null, {
    status: 302,
    headers: { Location: destination.href, "Cache-Control": "no-store" },
  });
}
