import type { SeoLinksViewerCapabilities } from "@/components/root/seo-links/types";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { countGglOrdersOnCheck } from "@/lib/seo/gogetlinks-links-badge.server";
import {
  isPlatformAdministrator,
  PLATFORM_SECTION_KEYS,
} from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { canApproveGglSpend } from "@/lib/seo/gogetlinks-access";
import { getCachedWesetupApplicationsCount } from "@/lib/seo/gogetlinks-applications.server";
import { isGglSlotReadyForApproval } from "@/lib/seo/gogetlinks-site-fit";

import { SeoLinksClient } from "./links-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Ссылочное продвижение GoGetLinks — SEO Wesetup",
};

/**
 * Раздел /root/seo/links — ссылочное продвижение wesetup.ru через GoGetLinks:
 * 1. Планировщик закупок на 30 дней с обязательным ручным подтверждением слота.
 * 2. Единый реестр закупок с прозрачной атрибуцией «Кто купил».
 * 3. Двусторонние чаты с вебмастерами и приёмка/доработка размещений.
 * 4. Срезы конкурентов Similarweb + позиции Topvisor + подключение GoGetLinks.
 */
export default async function RootSeoLinksPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, resolvedSearchParams] = await Promise.all([
    requireRoot(),
    searchParams ? searchParams : Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);
  const rawTargetUrl = resolvedSearchParams?.targetUrl;
  const rawKeyword = resolvedSearchParams?.keyword;
  const rawReview = resolvedSearchParams?.review;
  const rawTab = resolvedSearchParams?.tab;
  const initialTab = rawTab === "automation" || rawTab === "planner" || rawTab === "orders" || rawTab === "roi" ? rawTab : null;
  const initialReviewId = typeof rawReview === "string" && /^[1-9]\d{0,14}$/.test(rawReview) ? Number(rawReview) : null;
  const initialTargetUrl =
    typeof rawTargetUrl === "string" && rawTargetUrl.trim()
      ? rawTargetUrl.trim()
      : null;
  const initialTargetKeyword =
    typeof rawKeyword === "string" && rawKeyword.trim()
      ? rawKeyword.trim()
      : null;
  const viewer = await platformViewerForSession(session);

  const isSuperadmin = viewer.superadmin;
  const platformSections = isSuperadmin
    ? [...PLATFORM_SECTION_KEYS]
    : [...viewer.sections];
  const actor = {
    isRoot: isSuperadmin,
    platformSections,
  };
  const isPlatformAdmin = isPlatformAdministrator(actor);

  let allowSeoApproveWithinPlan = false;
  let accountConnected = false;
  let unreadThreads = 0;
  let pendingSlots = 0;
  let webmasterApplications = 0;
  let onCheckOrders = 0;

  try {
    const [account, unreadCount, approvalCandidates, applicationsCount, onCheckCount] = await Promise.all([
      db.gglAccount.findFirst({
        orderBy: { createdAt: "asc" },
        select: { id: true, allowSeoApproveWithinPlan: true },
      }),
      db.gglThread.count({
        where: {
          campaign: { isWesetup: true },
          OR: [{ unreadCount: { gt: 0 } }, { needsReply: true }],
        },
      }),
      db.gglPlannedSlot.findMany({
        where: {
          status: "pending_approval",
          plan: { campaign: { isWesetup: true } },
        },
        select: { status: true, targetUrl: true, anchor: true, donorSiteId: true, donorMetricsJson: true },
      }),
      getCachedWesetupApplicationsCount(),
      countGglOrdersOnCheck(),
    ]);
    accountConnected = Boolean(account);
    allowSeoApproveWithinPlan = Boolean(account?.allowSeoApproveWithinPlan);
    unreadThreads = unreadCount;
    pendingSlots = approvalCandidates.filter(isGglSlotReadyForApproval).length;
    webmasterApplications = applicationsCount;
    onCheckOrders = onCheckCount;
  } catch {
    accountConnected = false;
    allowSeoApproveWithinPlan = false;
  }

  const viewerCapabilities: SeoLinksViewerCapabilities = {
    userId: session.user.id,
    userName: session.user.name?.trim() || session.user.email?.trim() || "root",
    isSuperadmin,
    isPlatformAdmin,
    hasSeoSection: isSuperadmin || platformSections.includes("seo"),
    canApproveWithinPlan: canApproveGglSpend(actor, {
      allowSeoApproveWithinPlan,
      withinApprovedPlan: true,
    }),
    canManagePlans: canApproveGglSpend(actor, {
      allowSeoApproveWithinPlan,
      withinApprovedPlan: false,
    }),
  };

  return (
    <DomainMessagesBoundary namespaces={["rootGglDonorReview", "rootGglFirstMessage", "rootGglPlacement"]}>
      <SeoLinksClient
        viewer={viewerCapabilities}
        initialBadgeCount={webmasterApplications + unreadThreads + pendingSlots + onCheckOrders}
        initialHasPendingSlots={pendingSlots > 0}
        initialAccountConnected={accountConnected}
        initialAllowSeoApprove={allowSeoApproveWithinPlan}
        initialTargetUrl={initialTargetUrl}
        initialTargetKeyword={initialTargetKeyword}
        initialReviewId={initialReviewId}
        initialTab={initialTab}
      />
    </DomainMessagesBoundary>
  );
}
