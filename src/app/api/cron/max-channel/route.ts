import { NextResponse } from "next/server";

import { checkCronSecret } from "@/lib/cron-auth";
import { runAutopostTick } from "@/lib/channel-autopost/service.server";
import { publishDuePosts } from "@/lib/max/channel.server";
import { runWeeklyTick } from "@/lib/weekly-issue/service.server";
import { runWeeklyVideoTick } from "@/lib/weekly-video/service.server";
import { db } from "@/lib/db";
import { advanceCampaign } from "@/lib/smm/campaign.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET/POST /api/cron/max-channel — публикует запланированные посты в
 * каналы Telegram и MAX (ROOT → «Каналы Telegram и MAX») и готовит
 * автопосты дня (src/lib/channel-autopost) и еженедельный выпуск
 * (src/lib/weekly-issue). Повторный запуск безопасен: пост
 * захватывается статусом «sending» и уходит один раз.
 *
 * Crontab (раз в минуту):
 *   * * * * * curl -s -m 55 -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3002/api/cron/max-channel
 */
async function handle(request: Request) {
  const cronAuth = checkCronSecret(request);
  if (cronAuth) return cronAuth;
  try {
    const published = await publishDuePosts();
    const activeCampaigns=await db.smmCampaign.findMany({where:{status:{in:["draft","generating"]}},orderBy:{updatedAt:"asc"},take:2,select:{id:true}});
    for(const campaign of activeCampaigns)await advanceCampaign(campaign.id).catch(()=>undefined);
    // Автопосты дня: подготовка текста и фото через шлюз ProjectsFlow.
    // Сбой здесь не мешает публикации уже запланированного.
    const autopost = await runAutopostTick().catch((error) => {
      console.error("[autopost] tick failed", error instanceof Error ? error.message.slice(0, 200) : "UnknownError");
      return { active: -1 };
    });
    // Еженедельный выпуск (среда 09:00): сборка с понедельника, письмо — после выхода поста.
    const weekly = await runWeeklyTick().catch((error) => {
      console.error("[weekly] tick failed", error instanceof Error ? error.message.slice(0, 200) : "UnknownError");
      return { active: -1 };
    });
    // Еженедельное видео: сценарий через шлюз, сборка — агентом на ПК.
    const video = await runWeeklyVideoTick().catch((error) => {
      console.error("[weekly-video] tick failed", error instanceof Error ? error.message.slice(0, 200) : "UnknownError");
      return { active: -1 };
    });
    return NextResponse.json({ ok: true, ...published, autopost, weekly, video });
  } catch (error) {
    console.error("[max-channel] cron pass failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ ok: false, error: "pass failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
