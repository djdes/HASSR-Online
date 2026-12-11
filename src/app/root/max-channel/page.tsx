import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { channelBotInfo, channelBotToken } from "@/lib/max/channel.server";
import { telegramBotInfo, telegramChannelBotToken } from "@/lib/max/telegram-channel.server";
import { loadAutopostViews, readAutopostSettings } from "@/lib/channel-autopost/service.server";
import { codexGatewayConfigured } from "@/lib/codex-gateway";
import { loadWeeklyView } from "@/lib/weekly-issue/service.server";
import { loadWeeklyVideoView } from "@/lib/weekly-video/service.server";
import { AutopostsPanel } from "./autoposts-panel";
import { VideoPanel } from "./video-panel";
import { WeeklyPanel } from "./weekly-panel";
import { MaxChannelClient, type ChannelView, type PostView } from "./max-channel-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata() {
  const { getTranslations } = await import("next-intl/server");
  const t = await getTranslations("smmWorkspace");
  return { title: t("title") };
}

/**
 * ROOT → «Каналы Telegram и MAX»: СММ-посты в каналы WeSetup —
 * сразу, по расписанию (cron /api/cron/max-channel) или черновиком;
 * правка и удаление опубликованного; автоанонс статей блога.
 */
export default async function RootMaxChannelPage() {
  await requireRoot();
  const [bot, telegramBot, channels, posts, articles, autopostSettings, autopostItems, weekly, weeklyVideo] = await Promise.all([
    channelBotInfo(),
    telegramBotInfo(),
    db.maxChannel.findMany({ orderBy: [{ removed: "asc" }, { createdAt: "asc" }] }),
    db.maxChannelPost.findMany({ orderBy: { createdAt: "desc" }, take: 120 }),
    db.article.findMany({
      where: { publishedAt: { not: null, lte: new Date() } },
      orderBy: { publishedAt: "desc" },
      take: 30,
      select: { slug: true, title: true, excerpt: true },
    }),
    readAutopostSettings(),
    loadAutopostViews(),
    loadWeeklyView(),
    loadWeeklyVideoView(),
  ]);
  const maxToken = channelBotToken();
  const telegramToken = telegramChannelBotToken();

  const channelViews: ChannelView[] = channels.map((channel) => ({
    id: channel.id,
    platform: channel.platform as ChannelView["platform"],
    chatId: channel.chatId,
    title: channel.title,
    link: channel.link,
    botIsAdmin: channel.botIsAdmin,
    removed: channel.removed,
    announceBlog: channel.announceBlog,
  }));
  const postViews: PostView[] = posts.map((post) => ({
    id: post.id,
    channelId: post.channelId,
    text: post.text,
    images: post.images,
    media: Array.isArray(post.media) ? post.media as PostView["media"] : [],
    poll: post.poll as PostView["poll"],
    buttonText: post.buttonText,
    buttonUrl: post.buttonUrl,
    campaign: post.campaign,
    status: post.status as PostView["status"],
    scheduledAt: post.scheduledAt?.toISOString() ?? null,
    sentAt: post.sentAt?.toISOString() ?? null,
    url: post.url,
    error: post.error,
    source: post.source,
    createdAt: post.createdAt.toISOString(),
    rubric: post.rubric,
    clicks: post.clicks,
    qualityScore: post.qualityScore,
    qualityVerdict: post.qualityVerdict,
    approval: post.approval,
    silent: post.silent,
    pin: post.pin,
    disablePreview: post.disablePreview,
    protect: post.protect,
    deleteAt: post.deleteAt?.toISOString() ?? null,
  }));

  return (
    <DomainMessagesBoundary namespaces={["smmCampaign", "smmWorkspace", "weeklyVideo"]}><MaxChannelClient
      bots={{
        vk: {info:null,tokenConfigured:channels.some(c=>c.platform==="vk" && !!c.configEncrypted),separate:true},
        instagram: {info:null,tokenConfigured:channels.some(c=>c.platform==="instagram" && !!c.configEncrypted),separate:true},
        max: { info: bot, tokenConfigured: Boolean(maxToken.token), separate: maxToken.separate },
        telegram: { info: telegramBot, tokenConfigured: Boolean(telegramToken.token), separate: telegramToken.separate },
      }}
      channels={channelViews}
      posts={postViews}
      articles={articles}
      autoposts={
        <>
          <WeeklyPanel initial={weekly} />
          <AutopostsPanel initialItems={autopostItems} initialSettings={autopostSettings} gatewayConfigured={codexGatewayConfigured()} />
        </>
      }
      video={<VideoPanel initial={weeklyVideo} />}
    /></DomainMessagesBoundary>
  );
}
