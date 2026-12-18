"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  KeyRound,
  ListChecks,
  Loader2,
  MessageSquare,
  Inbox,
  TrendingUp,
  Bot,
} from "lucide-react";
import { toast } from "sonner";
import { SeoSubnav } from "@/components/root/seo-subnav";
import { ChatsTab } from "@/components/root/seo-links/ChatsTab";
import { ApplicationsTab } from "@/components/root/seo-links/ApplicationsTab";
import { DemandAndAccountTab } from "@/components/root/seo-links/DemandAndAccountTab";
import { OrdersRegistryTab } from "@/components/root/seo-links/OrdersRegistryTab";
import { PlannerTab } from "@/components/root/seo-links/PlannerTab";
import { RoiTab } from "@/components/root/seo-links/RoiTab";
import { AutomationTab } from "@/components/root/seo-links/AutomationTab";
import { SeoLinksHeaderMetrics } from "@/components/root/seo-links/SeoLinksHeaderMetrics";
import {
  getCachedOverview,
  invalidateApplicationsCache,
  invalidateOverviewCache,
  invalidateThreadMessagesCache,
  setCachedOverview,
} from "@/components/root/seo-links/tab-cache";
import type {
  GglOverviewResponse,
  SeoLinksViewerCapabilities,
} from "@/components/root/seo-links/types";

export type SeoLinksWorkspaceTab = "planner" | "orders" | "roi" | "automation" | "chats" | "demand" | "applications";

export interface SeoLinksClientProps {
  viewer: SeoLinksViewerCapabilities;
  initialBadgeCount: number;
  initialHasPendingSlots: boolean;
  initialAccountConnected: boolean;
  initialAllowSeoApprove: boolean;
  initialTargetUrl?: string | null;
  initialTargetKeyword?: string | null;
  initialReviewId?: number | null;
  initialTab?: SeoLinksWorkspaceTab | null;
}

export function SeoLinksClient({
  viewer,
  initialBadgeCount,
  initialHasPendingSlots,
  initialAccountConnected,
  initialAllowSeoApprove,
  initialTargetUrl = null,
  initialTargetKeyword = null,
  initialReviewId = null,
  initialTab = null,
}: SeoLinksClientProps) {
  const [activeTab, setActiveTab] = useState<SeoLinksWorkspaceTab>(() => {
    if (initialReviewId) return "orders";
    if (initialTargetUrl) return "planner";
    if (initialTab) return initialTab;
    if (initialHasPendingSlots) return "planner";
    if (!initialAccountConnected) return "demand";
    return "planner";
  });
  const [includeOtherProjects, setIncludeOtherProjects] = useState(false);
  const [overview, setOverview] = useState<GglOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [focusedThreadId, setFocusedThreadId] = useState<string | null>(null);
  const didApplyInitialTabRuleRef = useRef(Boolean(initialTargetUrl || initialReviewId || initialTab));
  const [liveApplicationsCount, setLiveApplicationsCount] = useState<number | null>(null);

  const handleOpenTab = useCallback((nextTab: SeoLinksWorkspaceTab) => {
    didApplyInitialTabRuleRef.current = true;
    setActiveTab(nextTab);
  }, []);

  const loadOverview = useCallback(
    async (otherProjectsFlag = includeOtherProjects, forceRefresh = false) => {
      if (!forceRefresh) {
        const cached = getCachedOverview(otherProjectsFlag);
        if (cached) {
          setOverview(cached);
          if (!didApplyInitialTabRuleRef.current) {
            didApplyInitialTabRuleRef.current = true;
            if (cached.metrics.counts.pendingApprovalSlots > 0) {
              setActiveTab("planner");
            }
          }
          setLoading(false);
          return;
        }
      } else {
        invalidateOverviewCache();
      }
      try {
        const response = await fetch(
          `/api/root/gogetlinks/overview?includeOtherProjects=${
            otherProjectsFlag ? "true" : "false"
          }`,
        );
        const data = (await response.json().catch(() => null)) as
          | (GglOverviewResponse & { error?: string })
          | null;
        if (!response.ok || !data) {
          throw new Error(
            data?.error ?? "Не удалось загрузить данные раздела ссылок",
          );
        }
        setCachedOverview(otherProjectsFlag, data);
        setOverview(data);
        if (!didApplyInitialTabRuleRef.current) {
          didApplyInitialTabRuleRef.current = true;
          if (!forceRefresh && data.metrics.counts.pendingApprovalSlots > 0) {
            setActiveTab("planner");
          }
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Ошибка загрузки обзора GoGetLinks",
        );
      } finally {
        setLoading(false);
      }
    },
    [includeOtherProjects],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadOverview(includeOtherProjects);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [includeOtherProjects, loadOverview]);

  useEffect(() => {
    if (!overview?.account) return;
    if ((overview.metrics.counts.webmasterApplications ?? 0) > 0 || liveApplicationsCount !== null) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/root/gogetlinks/applications", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as {
          snapshot?: { sourceTotal?: number; applications?: unknown[] };
        } | null;
        if (!cancelled && res.ok && data?.snapshot) {
          const total = Math.max(
            data.snapshot.sourceTotal ?? 0,
            Array.isArray(data.snapshot.applications) ? data.snapshot.applications.length : 0,
          );
          setLiveApplicationsCount(total);
        }
      } catch {
        // Ignore background pre-warm errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [overview?.account, overview?.metrics.counts.webmasterApplications, liveApplicationsCount]);

  async function handleSyncNow() {
    setSyncing(true);
    try {
      const response = await fetch("/api/root/gogetlinks/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeThreads: true }),
      });
      const data = (await response.json().catch(() => null)) as {
        campaignsCount?: number;
        ordersCount?: number;
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          data?.error ?? "Синхронизация с GoGetLinks завершилась с ошибкой",
        );
      }
      toast.success(
        `Синхронизировано с GoGetLinks: кампаний ${
          data?.campaignsCount ?? 0
        }, заявок ${data?.ordersCount ?? 0}`,
      );
      invalidateOverviewCache();
      invalidateApplicationsCache();
      invalidateThreadMessagesCache();
      await loadOverview(includeOtherProjects, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка синхронизации");
    } finally {
      setSyncing(false);
    }
  }

  function handleToggleOtherProjects(next: boolean) {
    setIncludeOtherProjects(next);
  }

  function handleJumpToThread(threadId: string | null, donorDomain?: string) {
    didApplyInitialTabRuleRef.current = true;
    if (threadId) {
      setFocusedThreadId(threadId);
      setActiveTab("chats");
      return;
    }
    if (donorDomain && overview) {
      const matched = overview.threads.find(
        (t) =>
          t.donorDomain?.toLowerCase() === donorDomain.trim().toLowerCase(),
      );
      if (matched) {
        setFocusedThreadId(matched.id);
        setActiveTab("chats");
        return;
      }
    }
    setActiveTab("chats");
    toast.info(
      "Отдельного диалога по этой заявке в GoGetLinks пока нет — открыт список переписок",
    );
  }

  const effectiveViewer = useMemo<SeoLinksViewerCapabilities>(() => {
    const allowSeo =
      overview?.account?.allowSeoApproveWithinPlan ?? initialAllowSeoApprove;
    const canApproveWithinPlan =
      viewer.isPlatformAdmin || (allowSeo && viewer.hasSeoSection);
    return {
      ...viewer,
      canApproveWithinPlan,
    };
  }, [
    viewer,
    overview?.account?.allowSeoApproveWithinPlan,
    initialAllowSeoApprove,
  ]);

  const counts = overview?.metrics.counts;
  const webmasterApplicationsCount =
    liveApplicationsCount ?? counts?.webmasterApplications ?? 0;
  const unreadMessagesCount = counts?.unreadThreads ?? 0;
  const webmasterNotificationsCount =
    webmasterApplicationsCount + unreadMessagesCount;
  const liveBadgeCount = counts
    ? webmasterNotificationsCount + counts.pendingApprovalSlots + counts.onCheckOrders
    : initialBadgeCount;

  const tabs: Array<{
    key: SeoLinksWorkspaceTab;
    label: string;
    icon: typeof CalendarClock;
    badge?: number;
    badgeLabel?: string;
    badgeTitle?: string;
  }> = [
    {
      key: "applications",
      label: "Заявки вебмастеров",
      icon: Inbox,
      badge: webmasterNotificationsCount,
      badgeLabel:
        unreadMessagesCount > 0 && webmasterApplicationsCount > 0
          ? `${webmasterApplicationsCount.toLocaleString("ru-RU")} · 💬 ${unreadMessagesCount}`
          : webmasterNotificationsCount.toLocaleString("ru-RU"),
      badgeTitle: `Заявок от вебмастеров: ${webmasterApplicationsCount.toLocaleString("ru-RU")} · непрочитанных сообщений: ${unreadMessagesCount}`,
    },
    {
      key: "planner",
      label: "Планировщик и слоты",
      icon: CalendarClock,
      badge: counts?.pendingApprovalSlots ?? 0,
    },
    {
      key: "orders",
      label: "Все закупки",
      icon: ListChecks,
      badge: counts?.onCheckOrders ?? 0,
    },
    {
      key: "roi",
      label: "Отдача",
      icon: TrendingUp,
    },
    {
      key: "automation",
      label: "Автоматика",
      icon: Bot,
    },
    {
      key: "chats",
      label: "Чаты",
      icon: MessageSquare,
      badge: counts?.unreadThreads ?? 0,
    },
    {
      key: "demand",
      label: "Подключение GoGetLinks",
      icon: KeyRound,
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">
          Ссылочное продвижение (GoGetLinks)
        </h1>
        <p className="mt-1 max-w-[820px] text-[14px] leading-relaxed text-[#6f7282]">
          Управление вечными ссылками wesetup.ru через GoGetLinks: приоритизация посадочных от спроса Similarweb и позиций Topvisor, подготовка статей, двусторонние чаты с вебмастерами и расписание слотов. Что работает само и как это выключить — вкладка «Автоматика».
        </p>
      </div>

      <SeoSubnav active="links" linksBadgeCount={liveBadgeCount} />

      <SeoLinksHeaderMetrics
        account={overview?.account ?? null}
        metrics={
          overview?.metrics
            ? {
                ...overview.metrics,
                counts: {
                  ...overview.metrics.counts,
                  webmasterApplications: webmasterApplicationsCount,
                },
              }
            : null
        }
        syncing={syncing}
        onSyncNow={() => void handleSyncNow()}
        includeOtherProjects={includeOtherProjects}
        onToggleIncludeOtherProjects={handleToggleOtherProjects}
        onOpenTab={handleOpenTab}
      />

      {/* 4 Workspace Tabs */}
      <div
        role="tablist"
        aria-label="Рабочие вкладки ссылочного продвижения"
        className="flex flex-wrap items-center gap-1.5 border-b border-[#ececf4] pb-3"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleOpenTab(tab.key)}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-[13.5px] font-medium transition-colors ${
                isActive
                  ? "bg-[#5566f6] text-white shadow-[0_10px_24px_-12px_rgba(85,102,246,0.55)]"
                  : "border border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
              }`}
            >
              <Icon
                className={`size-4 ${
                  isActive ? "text-white" : "text-[#5566f6]"
                }`}
              />
              {tab.label}
              {tab.badge && tab.badge > 0 ? (
                <span
                  title={tab.badgeTitle}
                  className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums ${
                    isActive
                      ? "bg-white text-[#3848c7]"
                      : "bg-[#eef1ff] text-[#3848c7]"
                  }`}
                >
                  {tab.badgeLabel ?? tab.badge.toLocaleString("ru-RU")}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {loading && !overview ? (
        <div className="flex items-center justify-center gap-2.5 rounded-3xl border border-[#ececf4] bg-white py-20 text-[14px] text-[#6f7282]">
          <Loader2 className="size-5 animate-spin text-[#5566f6]" />
          Загружаем данные закупок, чатов и расписания GoGetLinks…
        </div>
      ) : (
        <>
          {activeTab === "applications" ? (
            <ApplicationsTab
              campaigns={overview?.campaigns ?? []}
              defaultCampaignId={overview?.account?.defaultCampaignId ?? null}
              threads={overview?.threads ?? []}
              slots={overview?.slots ?? []}
              accountSyncedAt={overview?.account?.lastSyncedAt ?? null}
              expectedApplicationsCount={webmasterApplicationsCount}
              onCountChange={setLiveApplicationsCount}
              onJumpToThread={handleJumpToThread}
              onOrderCreated={() => {
                void loadOverview(includeOtherProjects, true);
                setActiveTab("orders");
              }}
            />
          ) : null}
          {activeTab === "planner" ? (
            <PlannerTab
              campaigns={overview?.campaigns ?? []}
              defaultGglCampaignId={overview?.account?.defaultCampaignId ?? null}
              accountConnected={Boolean(overview?.account)}
              plans={overview?.plans ?? []}
              slots={overview?.slots ?? []}
              threads={overview?.threads ?? []}
              orders={overview?.orders ?? []}
              viewer={effectiveViewer}
              initialTargetUrlFilter={initialTargetUrl}
              initialTargetKeyword={initialTargetKeyword}
              onJumpToThread={handleJumpToThread}
              onOpenTab={handleOpenTab}
              onRefresh={() => loadOverview(includeOtherProjects, true)}
            />
          ) : null}

          {activeTab === "orders" ? (
            <OrdersRegistryTab
              orders={overview?.orders ?? []}
              campaigns={overview?.campaigns ?? []}
              threads={overview?.threads ?? []}
              viewer={effectiveViewer}
              onJumpToThread={handleJumpToThread}
              onRefresh={() => loadOverview(includeOtherProjects, true)}
            />
          ) : null}

          {activeTab === "roi" ? <RoiTab /> : null}

          {activeTab === "automation" ? <AutomationTab viewer={viewer} /> : null}

          {activeTab === "chats" ? (
            <ChatsTab
              threads={overview?.threads ?? []}
              focusedThreadId={focusedThreadId}
              campaigns={overview?.campaigns ?? []}
              defaultCampaignId={overview?.account?.defaultCampaignId ?? null}
              orders={overview?.orders ?? []}
              slots={overview?.slots ?? []}
              accountSyncedAt={overview?.account?.lastSyncedAt ?? null}
              expectedApplicationsCount={webmasterApplicationsCount}
              onSelectThread={setFocusedThreadId}
              onRefreshOverview={() => loadOverview(includeOtherProjects, true)}
              onOrderCreated={() => {
                void loadOverview(includeOtherProjects, true);
              }}
            />
          ) : null}

          {activeTab === "demand" ? (
            <DemandAndAccountTab
              account={overview?.account ?? null}
              campaigns={overview?.campaigns ?? []}
              snapshots={overview?.similarwebSnapshots ?? []}
              viewer={effectiveViewer}
              onRefreshOverview={() => loadOverview(includeOtherProjects, true)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
