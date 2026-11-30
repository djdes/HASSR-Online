import { SeoSubnav } from "@/components/root/seo-subnav";
import { SimilarwebCompetitorsWorkspace } from "@/components/root/seo-links/SimilarwebCompetitorsWorkspace";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Конкуренты и сверка спроса (Similarweb) — SEO Wesetup",
};

/**
 * Раздел /root/seo/competitors — анализ трафика и поисковых кластеров конкурентов
 * через Similarweb (api-anything + OCR скриншотов) и сверка с позициями Topvisor
 * и посадочными страницами wesetup.ru.
 */
export default async function RootSeoCompetitorsPage() {
  const session = await requireRoot();

  let linksBadgeCount = 0;
  try {
    const [unreadThreads, pendingSlots] = await Promise.all([
      db.gglThread.count({
        where: {
          campaign: { isWesetup: true },
          OR: [{ unreadCount: { gt: 0 } }, { needsReply: true }],
        },
      }),
      db.gglPlannedSlot.count({
        where: {
          status: "pending_approval",
          plan: { campaign: { isWesetup: true } },
        },
      }),
    ]);
    linksBadgeCount = unreadThreads + pendingSlots;
  } catch {
    linksBadgeCount = 0;
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">
          Конкуренты и сверка спроса (Similarweb)
        </h1>
        <p className="mt-1 max-w-[820px] text-[14px] leading-relaxed text-[#6f7282]">
          Ключевые фразы и посадочные страницы конкурентов, позиции Topvisor и доступные метрики Similarweb. У каждой фразы указан источник: поисковая статистика, позиция в выдаче или текст страницы. Данные, которые не удалось измерить, не оцениваются автоматически.
        </p>
      </div>

      <SeoSubnav active="competitors" linksBadgeCount={linksBadgeCount} />

      <SimilarwebCompetitorsWorkspace key={session.user.id} cacheUserId={session.user.id} />
    </div>
  );
}
