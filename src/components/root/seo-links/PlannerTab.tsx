"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  CalendarClock,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Rocket,
  Save,
  ShieldCheck,
  SkipForward,
  Target,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { GglSchedulableFormat } from "@/lib/seo/gogetlinks-planner";
import {
  type GglSlotPreparationStatus,
  isGglSlotReadyForApproval,
  readDonorSiteFit,
} from "@/lib/seo/gogetlinks-site-fit";
import {
  badgeToneClass,
  formatAnchorKindLabel,
  formatPlacementFormatLabel,
  formatRub,
  formatOrderStatusBadge,
  formatSlotStatusBadge,
  generateClientIdempotencyKey,
  GGL_SUBMIT_UNCONFIRMED_MESSAGE,
  isGglSubmitUnconfirmed,
} from "@/lib/seo/gogetlinks-ui-format";
import { ArticleDrawer } from "./ArticleDrawer";
import { AutopilotSettings, PlannerInbox, SlotPreflightBadge, type InboxTarget } from "./PlannerInbox";
import type { PreflightFix } from "@/lib/seo/gogetlinks-preflight";
import { findSlotWebmasterThread } from "./planner-thread-lookup";
import { WebmasterMessage } from "./WebmasterMessage";
import { waitForPlannerPreparation } from "./planner-preparation";
import {
  formatRuShortDate,
  type GglCampaignDto,
  type GglOrderDto,
  type GglPlannedSlotDto,
  type GglSchedulePlanDto,
  type GglThreadDto,
  parseSlotAlternatives,
  parseSlotDonorMetrics,
  parseTopvisorSnapshot,
  SEO_BTN_OUTLINE_CLASS,
  SEO_BTN_PRIMARY_CLASS,
  SEO_BTN_SM_CLASS,
  SEO_CARD_CLASS,
  SEO_INPUT_CLASS,
  type SeoLinksViewerCapabilities,
  shortWesetupPath,
} from "./types";

export interface PlannerTabProps {
  campaigns: GglCampaignDto[];
  defaultGglCampaignId?: number | null;
  accountConnected?: boolean;
  plans: GglSchedulePlanDto[];
  slots: GglPlannedSlotDto[];
  threads?: GglThreadDto[];
  orders?: GglOrderDto[];
  viewer: SeoLinksViewerCapabilities;
  initialTargetUrlFilter?: string | null;
  initialTargetKeyword?: string | null;
  onJumpToThread?: (threadId: string | null, donorDomain?: string) => void;
  onOpenTab?: (tab: "orders" | "chats") => void;
  onRefresh: () => Promise<void> | void;
}

const WEEKDAYS: Array<{ day: number; short: string }> = [
  { day: 1, short: "Пн" },
  { day: 2, short: "Вт" },
  { day: 3, short: "Ср" },
  { day: 4, short: "Чт" },
  { day: 5, short: "Пт" },
  { day: 6, short: "Сб" },
  { day: 7, short: "Вс" },
];

type SlotFilterKey = "all" | "pending_approval" | "upcoming" | "ordered" | "placed" | "other";

/** Webmaster has put the link live: on our check, or already accepted and paid. */
const PLACED_ORDER_STATUSES = new Set(["on_check", "paid"]);

function getPlannerSlotCategory(
  slot: GglPlannedSlotDto,
  order?: GglOrderDto | null,
): Exclude<SlotFilterKey, "all"> {
  if (isGglSlotReadyForApproval(slot)) return "pending_approval";
  if (["planned", "preparing", "pending_approval"].includes(slot.status)) return "upcoming";
  if (slot.status === "ordered" || slot.status === "approved_sending") {
    return order && PLACED_ORDER_STATUSES.has(order.status) ? "placed" : "ordered";
  }
  return "other";
}

function indexOrdersBySlot(orders: GglOrderDto[]): Map<string, GglOrderDto> {
  const bySlot = new Map<string, GglOrderDto>();
  for (const order of orders) {
    if (!order.plannedSlotId) continue;
    const prev = bySlot.get(order.plannedSlotId);
    if (!prev || (order.createdAt ?? "") > (prev.createdAt ?? "")) {
      bySlot.set(order.plannedSlotId, order);
    }
  }
  return bySlot;
}

function normalizePlanDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [2, 5];
  const nums = raw
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return nums.length > 0 ? [...new Set(nums)].sort((a, b) => a - b) : [2, 5];
}

function normalizePlanFormats(raw: unknown): GglSchedulableFormat[] {
  if (!Array.isArray(raw)) return ["article", "note"];
  const list = raw.filter(
    (x): x is GglSchedulableFormat => x === "article" || x === "note",
  );
  return list.length > 0 ? [...new Set(list)] : ["article", "note"];
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

interface PlanEditorProps {
  initialPlan: GglSchedulePlanDto | null;
  wesetupCampaigns: GglCampaignDto[];
  canManagePlans: boolean;
  canEnsureCampaign: boolean;
  onSaved: () => Promise<void> | void;
}

function PlanEditorForm({
  initialPlan,
  wesetupCampaigns,
  canManagePlans,
  canEnsureCampaign,
  onSaved,
}: PlanEditorProps) {
  const defaultCampaignId =
    initialPlan?.campaignId ?? wesetupCampaigns[0]?.id ?? "";

  const [name, setName] = useState(
    initialPlan?.name ?? "Регулярное ссылочное продвижение wesetup.ru",
  );
  const [campaignId, setCampaignId] = useState(defaultCampaignId);
  const [ensuringCampaign, setEnsuringCampaign] = useState(false);
  const effectiveCampaignId = campaignId || defaultCampaignId;
  const [kind, setKind] = useState<"one_time" | "monthly">(
    initialPlan?.kind === "one_time" ? "one_time" : "monthly",
  );
  const [budgetRub, setBudgetRub] = useState(
    String(initialPlan?.budgetRub ?? 5000),
  );
  const [maxPricePerLinkRub, setMaxPricePerLinkRub] = useState(
    String(initialPlan?.maxPricePerLinkRub ?? 1200),
  );
  const [startsAt, setStartsAt] = useState(
    initialPlan?.startsAt ? initialPlan.startsAt.slice(0, 10) : todayIsoDate(),
  );
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(
    normalizePlanDays(initialPlan?.scheduleDaysOfWeek),
  );
  const [minTfCf, setMinTfCf] = useState(String(initialPlan?.minTfCf ?? 25));
  const [minTrust, setMinTrust] = useState(String(initialPlan?.minTrust ?? 7));
  const [minDailyTraffic, setMinDailyTraffic] = useState(
    String(initialPlan?.minDailyTraffic ?? 1000),
  );
  const [allowedFormats, setAllowedFormats] = useState<GglSchedulableFormat[]>(
    normalizePlanFormats(initialPlan?.allowedFormats),
  );
  const [anchorMixBrandPct, setAnchorMixBrandPct] = useState(
    String(initialPlan?.anchorMixBrandPct ?? 60),
  );
  const [isActive, setIsActive] = useState(initialPlan?.isActive ?? true);
  const [saving, setSaving] = useState(false);

  function applyPreset(preset: "yesbeat_benchmark" | "wave_10k" | "monthly_5k") {
    if (!canManagePlans) return;
    if (preset === "yesbeat_benchmark") {
      setName("Регламент YesBeat · Траст 8–10 · СМИ и Бизнес");
      setKind("monthly");
      setBudgetRub("10000");
      setMaxPricePerLinkRub("2500");
      setMinTfCf("25");
      setMinTrust("8");
      setMinDailyTraffic("1000");
      setAnchorMixBrandPct("60");
      setDaysOfWeek([2, 4]);
      setIsActive(true);
    } else if (preset === "wave_10k") {
      setName("Стартовая волна wesetup.ru · 10 000 ₽");
      setKind("one_time");
      setBudgetRub("10000");
      setMaxPricePerLinkRub("1500");
      setMinTfCf("20");
      setMinTrust("7");
      setMinDailyTraffic("500");
      setAnchorMixBrandPct("60");
      setDaysOfWeek([1, 3, 5]);
      setIsActive(true);
    } else {
      setName("Ежемесячный план wesetup.ru · 5 000 ₽/мес");
      setKind("monthly");
      setBudgetRub("5000");
      setMaxPricePerLinkRub("1500");
      setMinTfCf("20");
      setMinTrust("7");
      setMinDailyTraffic("500");
      setAnchorMixBrandPct("60");
      setDaysOfWeek([2, 5]);
      setIsActive(true);
    }
  }

  function toggleDay(day: number) {
    if (!canManagePlans) return;
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  }

  function toggleFormat(fmt: GglSchedulableFormat) {
    if (!canManagePlans) return;
    setAllowedFormats((prev) => {
      if (prev.includes(fmt)) {
        return prev.length > 1 ? prev.filter((f) => f !== fmt) : prev;
      }
      return [...prev, fmt];
    });
  }

  async function handleQuickEnsureCampaign() {
    if (!canEnsureCampaign) return;
    setEnsuringCampaign(true);
    try {
      const response = await fetch("/api/root/gogetlinks/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "WeSetup электронные журналы ХАССП",
          idempotencyKey: generateClientIdempotencyKey("planner-ensure-wesetup"),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        campaign?: { name: string; gglCampaignId: number };
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          data?.error ?? "Не удалось создать или привязать кампанию wesetup.ru",
        );
      }
      toast.success(
        data?.campaign
          ? `Кампания ${data.campaign.name} (#${data.campaign.gglCampaignId}) создана и закреплена`
          : "Кампания wesetup.ru готова и закреплена",
      );
      await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка создания кампании");
    } finally {
      setEnsuringCampaign(false);
    }
  }

  async function savePlan(overrideActive?: boolean) {
    if (!canManagePlans) return;
    if (!effectiveCampaignId) {
      toast.error(
        "Сначала создайте или синхронизируйте кампанию wesetup.ru",
      );
      return;
    }
    const parsedBudget = Number.parseInt(budgetRub, 10);
    const parsedMaxPrice = Number.parseInt(maxPricePerLinkRub, 10);
    if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
      toast.error("Укажите положительный бюджет плана в рублях");
      return;
    }
    if (!Number.isFinite(parsedMaxPrice) || parsedMaxPrice <= 0) {
      toast.error("Укажите потолок цены одной ссылки в рублях");
      return;
    }

    const nextActive =
      overrideActive !== undefined ? overrideActive : isActive;

    setSaving(true);
    try {
      const response = await fetch("/api/root/gogetlinks/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(initialPlan?.id ? { id: initialPlan.id } : {}),
          name: name.trim(),
          campaignId: effectiveCampaignId,
          kind,
          budgetRub: parsedBudget,
          maxPricePerLinkRub: parsedMaxPrice,
          startsAt,
          scheduleDaysOfWeek: daysOfWeek,
          minTfCf: Math.max(0, Number.parseInt(minTfCf, 10) || 0),
          minTrust: Math.max(0, Number.parseInt(minTrust, 10) || 0),
          minDailyTraffic: Math.max(
            0,
            Number.parseInt(minDailyTraffic, 10) || 0,
          ),
          allowedFormats,
          anchorMixBrandPct: Math.min(
            100,
            Math.max(0, Number.parseInt(anchorMixBrandPct, 10) || 50),
          ),
          isActive: nextActive,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        materializedSlots?: number;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error ?? "Не удалось сохранить план закупок");
      }
      setIsActive(nextActive);
      toast.success(
        data?.materializedSlots && data.materializedSlots > 0
          ? `План сохранён, построено новых слотов: ${data.materializedSlots}`
          : "Параметры плана закупок сохранены",
      );
      await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка сохранения плана");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {canManagePlans && !initialPlan ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] text-[#6f7282]">Быстрые шаблоны:</span>
          <button
            type="button"
            onClick={() => applyPreset("yesbeat_benchmark")}
            className={SEO_BTN_SM_CLASS}
          >
            Эталон YesBeat (Траст 8–10 · СМИ)
          </button>
          <button
            type="button"
            onClick={() => applyPreset("wave_10k")}
            className={SEO_BTN_SM_CLASS}
          >
            Разовый пакет 10 000 ₽
          </button>
          <button
            type="button"
            onClick={() => applyPreset("monthly_5k")}
            className={SEO_BTN_SM_CLASS}
          >
            Регулярный 5 000 ₽/мес
          </button>
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="xl:col-span-2">
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Название плана
          </label>
          <input
            type="text"
            value={name}
            disabled={!canManagePlans}
            onChange={(e) => setName(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Кампания wesetup.ru
          </label>
          <select
            value={effectiveCampaignId}
            disabled={!canManagePlans || wesetupCampaigns.length === 0}
            onChange={(e) => setCampaignId(e.target.value)}
            className={SEO_INPUT_CLASS}
          >
            {wesetupCampaigns.length === 0 ? (
              <option value="">Нет активной кампании wesetup.ru</option>
            ) : (
              wesetupCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (#{c.gglCampaignId})
                </option>
              ))
            )}
          </select>
          {wesetupCampaigns.length === 0 && canEnsureCampaign ? (
            <button
              type="button"
              disabled={ensuringCampaign}
              onClick={() => void handleQuickEnsureCampaign()}
              className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-medium text-[#3848c7] hover:underline disabled:opacity-50"
            >
              {ensuringCampaign ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Rocket className="size-3.5" />
              )}
              Создать и закрепить кампанию wesetup.ru
            </button>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Режим бюджета
          </label>
          <select
            value={kind}
            disabled={!canManagePlans}
            onChange={(e) =>
              setKind(e.target.value === "one_time" ? "one_time" : "monthly")
            }
            className={SEO_INPUT_CLASS}
          >
            <option value="monthly">Ежемесячный (₽/мес)</option>
            <option value="one_time">Разовый пакет (фиксированный пул)</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            {kind === "monthly" ? "Бюджет в месяц (₽)" : "Общий бюджет пакета (₽)"}
          </label>
          <input
            type="number" inputMode="numeric"
            min={100}
            step={500}
            value={budgetRub}
            disabled={!canManagePlans}
            onChange={(e) => setBudgetRub(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Потолок цены ссылки (₽)
          </label>
          <input
            type="number" inputMode="numeric"
            min={100}
            step={50}
            value={maxPricePerLinkRub}
            disabled={!canManagePlans}
            onChange={(e) => setMaxPricePerLinkRub(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Дата старта расписания
          </label>
          <input
            type="date"
            value={startsAt}
            disabled={!canManagePlans}
            onChange={(e) => setStartsAt(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Безанкор / бренд в анкор-листе (%)
          </label>
          <input
            type="number" inputMode="decimal"
            min={0}
            max={100}
            value={anchorMixBrandPct}
            disabled={!canManagePlans}
            onChange={(e) => setAnchorMixBrandPct(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <div className="mb-1 text-[12px] font-medium text-[#6f7282]">
            Дни недели подготовки слотов
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((w) => {
              const checked = daysOfWeek.includes(w.day);
              return (
                <button
                  key={w.day}
                  type="button"
                  disabled={!canManagePlans}
                  onClick={() => toggleDay(w.day)}
                  className={`h-9 min-w-[40px] rounded-xl border px-2.5 text-[12.5px] font-medium transition-colors ${
                    checked
                      ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]"
                      : "border-[#dcdfed] bg-white text-[#6f7282] hover:border-[#5566f6]/40"
                  } disabled:opacity-60`}
                >
                  {w.short}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Мин. TF/CF донора
          </label>
          <input
            type="number" inputMode="decimal"
            min={0}
            max={100}
            value={minTfCf}
            disabled={!canManagePlans}
            onChange={(e) => setMinTfCf(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Мин. Траст GGL
          </label>
          <input
            type="number" inputMode="decimal"
            min={0}
            max={100}
            value={minTrust}
            disabled={!canManagePlans}
            onChange={(e) => setMinTrust(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#6f7282]">
            Мин. трафик/сутки
          </label>
          <input
            type="number" inputMode="numeric"
            min={0}
            step={50}
            value={minDailyTraffic}
            disabled={!canManagePlans}
            onChange={(e) => setMinDailyTraffic(e.target.value)}
            className={SEO_INPUT_CLASS}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ececf4] pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[12.5px] text-[#6f7282]">Форматы размещения:</span>
          {(["article", "note"] as const).map((fmt) => {
            const active = allowedFormats.includes(fmt);
            return (
              <label
                key={fmt}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-[#0b1024]"
              >
                <input
                  type="checkbox"
                  checked={active}
                  disabled={!canManagePlans}
                  onChange={() => toggleFormat(fmt)}
                  className="size-4 rounded border-[#dcdfed] text-[#5566f6]"
                />
                {fmt === "article"
                  ? "Статья (наш готовый материал)"
                  : "Заметка (ТЗ вебмастеру)"}
              </label>
            );
          })}
        </div>

        {canManagePlans ? (
          <div className="flex flex-wrap items-center gap-2">
            {initialPlan ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void savePlan(!isActive)}
                className={SEO_BTN_OUTLINE_CLASS}
              >
                {isActive ? (
                  <>
                    <Pause className="size-4 text-[#92400e]" />
                    Поставить на паузу
                  </>
                ) : (
                  <>
                    <Play className="size-4 text-[#116b2a]" />
                    Возобновить план
                  </>
                )}
              </button>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={() => void savePlan()}
              className={SEO_BTN_PRIMARY_CLASS}
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              {initialPlan ? "Сохранить расписание" : "Создать план и слоты"}
            </button>
          </div>
        ) : (
          <span className="text-[12.5px] text-[#6f7282]">
            Изменение лимитов бюджета доступно владельцу и администраторам платформы
          </span>
        )}
      </div>
    </div>
  );
}

function applyServerTiming(
  prev: { startedAtMs: number; elapsedSec: number },
  status: GglSlotPreparationStatus | null | undefined,
): { startedAtMs: number; elapsedSec: number } {
  if (typeof status?.elapsedSec === "number" && Number.isFinite(status.elapsedSec) && status.elapsedSec > 0) {
    return {
      startedAtMs: Date.now() - status.elapsedSec * 1000,
      elapsedSec: status.elapsedSec,
    };
  }
  if (typeof status?.startedAtMs === "number" && Number.isFinite(status.startedAtMs) && status.startedAtMs > 0) {
    const elapsedSec = Math.max(1, Math.round((Date.now() - status.startedAtMs) / 1000));
    return {
      startedAtMs: Date.now() - elapsedSec * 1000,
      elapsedSec,
    };
  }
  return { startedAtMs: prev.startedAtMs, elapsedSec: prev.elapsedSec };
}

export function PlannerTab({
  campaigns,
  defaultGglCampaignId = null,
  accountConnected = false,
  plans,
  slots,
  threads = [],
  orders = [],
  viewer,
  initialTargetUrlFilter = null,
  initialTargetKeyword = null,
  onJumpToThread,
  onOpenTab,
  onRefresh,
}: PlannerTabProps) {
  const t = useTranslations("rootGglDonorReview");
  const wesetupCampaigns = useMemo(() => {
    const filtered = campaigns.filter((c) => c.isWesetup);
    return [...filtered].sort((a, b) => {
      const rank = (c: GglCampaignDto): number => {
        if (defaultGglCampaignId && c.gglCampaignId === defaultGglCampaignId) return 0;
        if (c.state === "active") return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });
  }, [campaigns, defaultGglCampaignId]);
  const campaignById = useMemo(
    () => new Map(campaigns.map((c) => [c.id, c])),
    [campaigns],
  );

  const [selectedPlanId, setSelectedPlanId] = useState<string | "new">(
    () => plans[0]?.id ?? "new",
  );
  const [slotFilter, setSlotFilter] = useState<SlotFilterKey>("all");
  const orderBySlotId = useMemo(() => indexOrdersBySlot(orders), [orders]);
  const [targetUrlFilter, setTargetUrlFilter] = useState<string>(() =>
    initialTargetUrlFilter ? shortWesetupPath(initialTargetUrlFilter) : "all",
  );
  const [targetKeywordHint, setTargetKeywordHint] = useState<string | null>(
    () => initialTargetKeyword?.trim() || null,
  );
  const [drawerSlotId, setDrawerSlotId] = useState<string | null>(null);
  const [busySlotId, setBusySlotId] = useState<string | null>(null);
  const [donorSwapMenuSlotId, setDonorSwapMenuSlotId] = useState<string | null>(
    null,
  );
  const [agentRun, setAgentRun] = useState<{
    active: boolean;
    slotId: string | null;
    targetUrl: string;
    keyword: string | null;
    stepIndex: number;
    startedAtMs: number;
    elapsedSec: number;
    completedReady: boolean;
    error: string | null;
    statusMessage: string | null;
    candidateDomains?: string[];
  } | null>(null);
  const autoCheckedKeysRef = useRef<Set<string>>(new Set());
  const preparationRequest = useRef<AbortController | null>(null);
  useEffect(() => () => preparationRequest.current?.abort(), []);

  function beginPreparation() {
    preparationRequest.current?.abort();
    const controller = new AbortController();
    preparationRequest.current = controller;
    return controller;
  }

  async function followPreparation(
    slotId: string,
    initial: GglPlannedSlotDto | undefined,
    initialStatus: GglSlotPreparationStatus | null,
    controller: AbortController,
  ) {
    let latestStatus: GglSlotPreparationStatus | null = initialStatus;
    const result = await waitForPlannerPreparation(initial, {
      signal: controller.signal,
      initialStatus,
      refresh: onRefresh,
      onStatus: (status) => {
        latestStatus = status;
        if (!status) return;
        setAgentRun((prev) =>
          prev
            ? {
                ...prev,
                ...applyServerTiming(prev, status),
                statusMessage: status.message,
                candidateDomains: status.candidateDomains ?? prev.candidateDomains,
              }
            : null,
        );
      },
      reload: async () => {
        const response = await fetch(`/api/root/gogetlinks/slots/${encodeURIComponent(slotId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "prepare_now" }), signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || t("reviewFailed"));
        return {
          slot: payload.slot as GglPlannedSlotDto | undefined,
          preparationStatus: (payload.preparationStatus ?? null) as GglSlotPreparationStatus | null,
        };
      },
    });
    if (controller.signal.aborted) throw new Error(t("reviewFailed"));
    return { slot: result, preparationStatus: latestStatus };
  }

  useEffect(() => {
    if (initialTargetUrlFilter) {
      setTargetUrlFilter(shortWesetupPath(initialTargetUrlFilter));
    }
    if (initialTargetKeyword) {
      setTargetKeywordHint(initialTargetKeyword.trim());
    }
  }, [initialTargetUrlFilter, initialTargetKeyword]);

  useEffect(() => {
    if (!agentRun?.active) return;
    const timer = window.setInterval(() => {
      setAgentRun((prev) => {
        if (!prev || !prev.active) return prev;
        const elapsedSec = Math.max(
          1,
          Math.floor((Date.now() - prev.startedAtMs) / 1000),
        );
        return { ...prev, elapsedSec };
      });
    }, 800);
    return () => window.clearInterval(timer);
  }, [agentRun?.active]);

  // Stable client idempotency key per slot approval attempt to prevent double-spend on retries
  const approveKeysRef = useRef<Map<string, string>>(new Map());

  const activePlan = useMemo(() => {
    if (selectedPlanId === "new") return null;
    return plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null;
  }, [plans, selectedPlanId]);

  const drawerSlot = useMemo(
    () => slots.find((s) => s.id === drawerSlotId) ?? null,
    [slots, drawerSlotId],
  );

  const targetPageOptions = useMemo(() => {
    const countsByTarget = new Map<string, number>();
    for (const s of slots) {
      if (!s.targetUrl) continue;
      const cleanPath = shortWesetupPath(s.targetUrl);
      countsByTarget.set(cleanPath, (countsByTarget.get(cleanPath) ?? 0) + 1);
    }
    if (targetUrlFilter !== "all" && !countsByTarget.has(targetUrlFilter)) {
      countsByTarget.set(targetUrlFilter, 0);
    }
    return [...countsByTarget.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0], "ru");
    });
  }, [slots, targetUrlFilter]);

  const slotsForTargetFilter = useMemo(() => {
    if (targetUrlFilter === "all") return slots;
    return slots.filter(
      (s) => s.targetUrl && shortWesetupPath(s.targetUrl) === targetUrlFilter,
    );
  }, [slots, targetUrlFilter]);

  const filteredSlots = useMemo(() => {
    return slotsForTargetFilter.filter((slot) =>
      slotFilter === "all"
        ? true
        : getPlannerSlotCategory(slot, orderBySlotId.get(slot.id)) === slotFilter,
    );
  }, [slotsForTargetFilter, slotFilter, orderBySlotId]);

  const nextAssignableSlot = useMemo(() => {
    if (targetUrlFilter === "all") return null;
    const mutable = slots.filter((slot) => {
      const planCampaign = slot.plan?.campaignId
        ? campaignById.get(slot.plan.campaignId)
        : undefined;
      const isWesetupSlot = planCampaign ? planCampaign.isWesetup : true;
      return (
        isWesetupSlot &&
        slot.status !== "preparing" &&
        slot.status !== "ordered" &&
        slot.status !== "approved_sending" &&
        slot.status !== "skipped" &&
        (!slot.targetUrl || shortWesetupPath(slot.targetUrl) !== targetUrlFilter)
      );
    });
    const plannedFirst = mutable.find((s) => s.status === "planned");
    return plannedFirst ?? mutable[0] ?? null;
  }, [slots, targetUrlFilter, campaignById]);

  const counts = useMemo(() => {
    let pending = 0;
    let upcoming = 0;
    let ordered = 0;
    let placed = 0;
    let other = 0;
    for (const s of slotsForTargetFilter) {
      const category = getPlannerSlotCategory(s, orderBySlotId.get(s.id));
      if (category === "pending_approval") pending += 1;
      else if (category === "upcoming") upcoming += 1;
      else if (category === "ordered") ordered += 1;
      else if (category === "placed") placed += 1;
      else other += 1;
    }
    return { pending, upcoming, ordered, placed, other };
  }, [slotsForTargetFilter, orderBySlotId]);

  /** Sends one approval; resolves to "sent" | "unconfirmed", throws with the server message. */
  async function requestApprove(slot: GglPlannedSlotDto): Promise<"sent" | "unconfirmed"> {
    let key = approveKeysRef.current.get(slot.id);
    if (!key) {
      key = generateClientIdempotencyKey(`slot-approve-${slot.id}`);
      approveKeysRef.current.set(slot.id, key);
    }
    const response = await fetch(
      `/api/root/gogetlinks/slots/${encodeURIComponent(slot.id)}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idempotencyKey: key }),
      },
    );
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    const unconfirmed = isGglSubmitUnconfirmed(data);
    if (!response.ok && !unconfirmed) {
      // Keep the key: retrying after a timeout must reuse the same request, not start a new one.
      throw new Error(data?.error ?? "Не удалось подтвердить и отправить закупку в GoGetLinks");
    }
    approveKeysRef.current.delete(slot.id);
    return unconfirmed ? "unconfirmed" : "sent";
  }

  /** Error toast with the button that fixes the cause, when the message names one. */
  function toastApproveError(slot: GglPlannedSlotDto, message: string) {
    const fix: PreflightFix | null = /Написать новую статью|нужна новая статья/i.test(message)
      ? "regenerate_article"
      : /ссылк[аиу]|анкор|Статья \/ ТЗ/i.test(message)
        ? "open_article"
        : /донор|площадк|цена|незавершённая заявка/i.test(message)
          ? "swap_donor"
          : null;
    toast.error(message, fix ? {
      duration: 15000,
      action: { label: fix === "swap_donor" ? "Сменить донора" : fix === "regenerate_article" ? "Написать новую статью" : "Открыть статью", onClick: () => handleFix(slot, fix) },
    } : { duration: 10000 });
  }

  function handleFix(slot: GglPlannedSlotDto, fix: PreflightFix) {
    if (fix === "pick_donor") void handlePrepareSlotNow(slot, false);
    else if (fix === "swap_donor") void handleSwapDonor(slot);
    else if (fix === "open_article" || fix === "regenerate_article") setDrawerSlotId(slot.id);
    else if (fix === "top_up") window.open("https://gogetlinks.net/", "_blank", "noopener");
    else toast.info("Кампания откроется автоматически при следующей синхронизации (каждые 10 минут). Можно нажать «Синхронизировать» вверху.");
  }

  async function handleCancelAutopilot(slot: GglPlannedSlotDto) {
    const response = await fetch("/api/root/gogetlinks/autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel", slotId: slot.id }),
    });
    if (response.ok) toast.success("Автопокупка отменена");
    else toast.error("Не удалось отменить автопокупку");
    await onRefresh();
  }

  const [bulkBusy, setBulkBusy] = useState(false);
  async function handleBulkApprove(readySlots: GglPlannedSlotDto[]) {
    const sum = readySlots.reduce((acc, slot) => acc + (slot.preflight?.priceRub ?? slot.maxPriceRub), 0);
    if (!window.confirm(`Отправить в GoGetLinks ${readySlots.length} заявок примерно на ${formatRub(sum)}? Деньги заморозятся в GGL.`)) return;
    setBulkBusy(true);
    let sent = 0;
    const failed: string[] = [];
    for (const slot of readySlots) {
      setBusySlotId(slot.id);
      try {
        await requestApprove(slot);
        sent += 1;
      } catch (err) {
        failed.push(`${slot.donorDomain ?? slot.id}: ${err instanceof Error ? err.message : "ошибка"}`);
      }
    }
    setBusySlotId(null);
    setBulkBusy(false);
    if (sent) toast.success(`Отправлено заявок: ${sent}`);
    if (failed.length) toast.error(`Не отправлены (${failed.length}): ${failed.join("; ")}`, { duration: 20000 });
    await onRefresh();
  }

  function handleInboxOpen(target: InboxTarget) {
    if (target === "pending") {
      setSlotFilter("pending_approval");
      document.getElementById("ggl-planner-slots")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else onOpenTab?.(target);
  }

  // Telegram links open /root/seo/links?slot=<id>: show that slot.
  const [highlightSlotId, setHighlightSlotId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("slot");
    if (id) setHighlightSlotId(id);
  }, []);
  useEffect(() => {
    if (!highlightSlotId) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`ggl-slot-${highlightSlotId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [highlightSlotId, slots.length]);

  async function handleApproveSlot(slot: GglPlannedSlotDto) {
    setBusySlotId(slot.id);
    try {
      const result = await requestApprove(slot);
      if (result === "unconfirmed") {
        toast.warning(GGL_SUBMIT_UNCONFIRMED_MESSAGE);
      } else {
        toast.success(
          `Заявка на ${slot.donorDomain ?? "донора"} отправлена в GoGetLinks`,
        );
      }
      await onRefresh();
    } catch (err) {
      toastApproveError(slot, err instanceof Error ? err.message : "Ошибка подтверждения");
      await onRefresh();
    } finally {
      setBusySlotId(null);
    }
  }

  async function handleSkipSlot(slot: GglPlannedSlotDto) {
    setBusySlotId(slot.id);
    try {
      const response = await fetch(
        `/api/root/gogetlinks/slots/${encodeURIComponent(slot.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "skip" }),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error ?? "Не удалось пропустить слот");
      }
      toast.success(`Слот ${formatRuShortDate(slot.scheduledDate)} пропущен`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка пропуска слота");
    } finally {
      setBusySlotId(null);
    }
  }

  async function handleSwapDonor(slot: GglPlannedSlotDto, donorSiteId?: number) {
    setBusySlotId(slot.id);
    setDonorSwapMenuSlotId(null);
    try {
      const response = await fetch(
        `/api/root/gogetlinks/slots/${encodeURIComponent(slot.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "swap_donor",
            ...(donorSiteId ? { donorSiteId } : {}),
          }),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error ?? "Не удалось сменить донора");
      }
      toast.success("Площадка-донор для слота заменена из резерва");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка смены донора");
    } finally {
      setBusySlotId(null);
    }
  }

  async function handleAssignTargetToSlot(
    slot: GglPlannedSlotDto,
    targetUrl: string,
    targetKeyword?: string | null,
    autoTriggered = false,
  ) {
    const cleanTarget = shortWesetupPath(targetUrl);
    const cleanKw = targetKeyword?.trim() || slot.targetKeyword || null;
    const controller = beginPreparation();
    setBusySlotId(slot.id);
    setAgentRun({
      active: true,
      slotId: slot.id,
      targetUrl: cleanTarget,
      keyword: cleanKw,
      stepIndex: 0,
      startedAtMs: Date.now(),
      elapsedSec: 0,
      completedReady: false,
      error: null,
      statusMessage: null,
    });
    try {
      const response = await fetch(
        `/api/root/gogetlinks/slots/${encodeURIComponent(slot.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "assign_target",
            targetUrl: cleanTarget,
            prepareNow: true,
            ...(cleanKw ? { targetKeyword: cleanKw } : {}),
          }),
          signal: controller.signal,
        },
      );
      const data = (await response.json().catch(() => null)) as {
        slot?: GglPlannedSlotDto;
        preparationStatus?: GglSlotPreparationStatus | null;
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          data?.error ?? "Не удалось назначить посадочную страницу на слот",
        );
      }
      const initialStatus = data?.preparationStatus ?? null;
      setAgentRun((prev) =>
        prev
          ? {
              ...prev,
              ...applyServerTiming(prev, initialStatus),
              stepIndex: 2,
              statusMessage: initialStatus?.message ?? prev.statusMessage,
              candidateDomains: initialStatus?.candidateDomains ?? prev.candidateDomains,
            }
          : null,
      );
      const { slot: preparedSlot, preparationStatus } = await followPreparation(
        slot.id,
        data?.slot,
        initialStatus,
        controller,
      );
      const ready = preparedSlot ? isGglSlotReadyForApproval(preparedSlot) : false;
      const isFailure =
        !ready &&
        (preparationStatus?.phase === "failed" || preparationStatus?.phase === "no_donors");
      const failureMessage = isFailure ? preparationStatus?.message ?? null : null;
      setAgentRun((prev) =>
        prev
          ? {
              ...prev,
              ...applyServerTiming(prev, preparationStatus),
              active: false,
              stepIndex: ready ? 4 : 2,
              completedReady: ready,
              error: failureMessage,
              statusMessage: preparationStatus?.message ?? prev.statusMessage,
              candidateDomains: preparationStatus?.candidateDomains ?? prev.candidateDomains,
            }
          : null,
      );
      if (!autoTriggered) {
        if (ready) {
          toast.success(
            `ИИ-агент проверил ${cleanTarget} и подобрал площадку для слота ${formatRuShortDate(slot.scheduledDate)}`,
          );
        } else if (failureMessage) {
          toast.error(failureMessage);
        } else {
          toast.info(preparationStatus?.message ?? t("reviewWaiting", { target: cleanTarget }));
        }
      }
      await onRefresh();
    } catch (err) {
      if (controller.signal.aborted) return;
      const message =
        err instanceof Error ? err.message : "Ошибка назначения посадочной";
      setAgentRun((prev) =>
        prev ? { ...prev, active: false, error: message } : null,
      );
      toast.error(message);
    } finally {
      setBusySlotId(null);
    }
  }

  async function handlePrepareSlotNow(
    slot: GglPlannedSlotDto,
    autoTriggered = false,
  ) {
    const cleanTarget = slot.targetUrl
      ? shortWesetupPath(slot.targetUrl)
      : targetUrlFilter !== "all"
        ? targetUrlFilter
        : "/journals-info";
    const cleanKw = slot.targetKeyword || targetKeywordHint || null;
    const controller = beginPreparation();
    setBusySlotId(slot.id);
    setAgentRun({
      active: true,
      slotId: slot.id,
      targetUrl: cleanTarget,
      keyword: cleanKw,
      stepIndex: 0,
      startedAtMs: Date.now(),
      elapsedSec: 0,
      completedReady: false,
      error: null,
      statusMessage: null,
    });
    try {
      const response = await fetch(
        `/api/root/gogetlinks/slots/${encodeURIComponent(slot.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare_now",
          }),
          signal: controller.signal,
        },
      );
      const data = (await response.json().catch(() => null)) as {
        slot?: GglPlannedSlotDto;
        preparationStatus?: GglSlotPreparationStatus | null;
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          data?.error ?? "Не удалось запустить проверку слота ИИ-агентом",
        );
      }
      const initialStatus = data?.preparationStatus ?? null;
      setAgentRun((prev) =>
        prev
          ? {
              ...prev,
              ...applyServerTiming(prev, initialStatus),
              stepIndex: 2,
              statusMessage: initialStatus?.message ?? prev.statusMessage,
              candidateDomains: initialStatus?.candidateDomains ?? prev.candidateDomains,
            }
          : null,
      );
      const { slot: preparedSlot, preparationStatus } = await followPreparation(
        slot.id,
        data?.slot,
        initialStatus,
        controller,
      );
      const ready = preparedSlot ? isGglSlotReadyForApproval(preparedSlot) : false;
      const isFailure =
        !ready &&
        (preparationStatus?.phase === "failed" || preparationStatus?.phase === "no_donors");
      const failureMessage = isFailure ? preparationStatus?.message ?? null : null;
      setAgentRun((prev) =>
        prev
          ? {
              ...prev,
              ...applyServerTiming(prev, preparationStatus),
              active: false,
              stepIndex: ready ? 4 : 2,
              completedReady: ready,
              error: failureMessage,
              statusMessage: preparationStatus?.message ?? prev.statusMessage,
              candidateDomains: preparationStatus?.candidateDomains ?? prev.candidateDomains,
            }
          : null,
      );
      if (!autoTriggered) {
        if (ready) {
          toast.success(
            `ИИ-агент завершил проверку слота ${formatRuShortDate(slot.scheduledDate)} — донор ${preparedSlot?.donorDomain ?? ""} готов к подтверждению`,
          );
        } else if (failureMessage) {
          toast.error(failureMessage);
        } else {
          toast.info(preparationStatus?.message ?? t("reviewWaiting", { target: cleanTarget }));
        }
      }
      await onRefresh();
    } catch (err) {
      if (controller.signal.aborted) return;
      const message =
        err instanceof Error ? err.message : "Ошибка проверки ИИ-агентом";
      setAgentRun((prev) =>
        prev ? { ...prev, active: false, error: message } : null,
      );
      if (!autoTriggered) {
        toast.error(message);
      }
    } finally {
      setBusySlotId(null);
    }
  }

  // Auto-run AI agent check when user enters by filter or selects a filtered targetUrl
  useEffect(() => {
    if (targetUrlFilter === "all" || busySlotId !== null || agentRun?.active) {
      return;
    }
    const autoKey = `${targetUrlFilter}::${targetKeywordHint ?? ""}`;
    if (autoCheckedKeysRef.current.has(autoKey)) {
      return;
    }
    const unreadySlotForTarget = slotsForTargetFilter.find(
      (s) =>
        !isGglSlotReadyForApproval(s) &&
        (s.status === "planned" || s.status === "pending_approval"),
    );
    if (unreadySlotForTarget) {
      autoCheckedKeysRef.current.add(autoKey);
      void handlePrepareSlotNow(unreadySlotForTarget, true);
      return;
    }
    if (slotsForTargetFilter.length === 0 && nextAssignableSlot) {
      autoCheckedKeysRef.current.add(autoKey);
      void handleAssignTargetToSlot(
        nextAssignableSlot,
        targetUrlFilter,
        targetKeywordHint,
        true,
      );
    }
  }, [
    targetUrlFilter,
    targetKeywordHint,
    slotsForTargetFilter,
    nextAssignableSlot,
    busySlotId,
    agentRun?.active,
  ]);

  return (
    <div className="space-y-5">
      <PlannerInbox
        slots={slots}
        orders={orders}
        threads={threads}
        viewer={viewer}
        bulkBusy={bulkBusy}
        onBulkApprove={(ready) => void handleBulkApprove(ready)}
        onOpen={handleInboxOpen}
      />

      <div className="flex items-start gap-3 rounded-2xl border border-[#d8deff] bg-[#eef1ff]/65 px-4 py-3 text-[13px] text-[#0b1024]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#3848c7]" />
        <div>
          <span className="font-semibold text-[#3848c7]">
            Защита от автосписаний:
          </span>{" "}
          планировщик сам готовит слоты за 7 дней и проверяет их перед закупкой (🟢 — можно покупать, 🔴 — что поправить). Деньги замораживаются{" "}
          <strong>только по вашему клику «Подтвердить закупку»</strong> или автопилотом в пределах лимитов ниже — с предупреждением в Telegram и кнопкой «Отменить».
        </div>
      </div>

      <AutopilotSettings viewer={viewer} onChanged={() => void onRefresh()} />

      {/* Plan Settings Card */}
      <section className={SEO_CARD_CLASS}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              <CalendarClock className="size-4 text-[#5566f6]" />
              Настройки расписания и лимитов
            </div>
            <p className="mt-0.5 text-[13px] text-[#6f7282]">
              Можно вести разовый стартовый пакет (например, 10 000 ₽) и регулярный ежемесячный план (например, 5 000 ₽/мес).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {plans.map((p) => {
              const selected = activePlan?.id === p.id && selectedPlanId !== "new";
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPlanId(p.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    selected
                      ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]"
                      : "border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40"
                  }`}
                >
                  <span
                    className={`size-2 rounded-full ${
                      p.isActive ? "bg-[#116b2a]" : "bg-[#9b9fb3]"
                    }`}
                  />
                  {p.name} · {formatRub(p.budgetRub)}
                  {p.kind === "monthly" ? "/мес" : ""}
                </button>
              );
            })}
            {viewer.canManagePlans ? (
              <button
                type="button"
                onClick={() => setSelectedPlanId("new")}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  selectedPlanId === "new" || plans.length === 0
                    ? "border-[#5566f6] bg-[#5566f6] text-white"
                    : "border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40"
                }`}
              >
                <Plus className="size-3.5" />
                Новый план
              </button>
            ) : null}
          </div>
        </div>

        <PlanEditorForm
          key={
            selectedPlanId === "new" || !activePlan
              ? `new-plan:${wesetupCampaigns[0]?.id ?? "none"}`
              : `${activePlan.id}:${activePlan.updatedAt ?? ""}`
          }
          initialPlan={selectedPlanId === "new" ? null : activePlan}
          wesetupCampaigns={wesetupCampaigns}
          canManagePlans={viewer.canManagePlans}
          canEnsureCampaign={Boolean(viewer.isSuperadmin && accountConnected)}
          onSaved={onRefresh}
        />
      </section>

      {/* 30-Day Calendar Slots Table */}
      <section id="ggl-planner-slots" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  key: "all",
                  label: `Все слоты · ${slotsForTargetFilter.length}`,
                },
                {
                  key: "pending_approval",
                  label: `Ждут подтверждения · ${counts.pending}`,
                },
                {
                  key: "upcoming",
                  label: `В расписании / подготовке · ${counts.upcoming}`,
                },
                { key: "ordered", label: `Отправлены, у вебмастера · ${counts.ordered}` },
                { key: "placed", label: `Размещены · ${counts.placed}` },
                { key: "other", label: `Пропущены / сбои · ${counts.other}` },
              ] as Array<{ key: SlotFilterKey; label: string }>
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setSlotFilter(f.key)}
                className={`rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                  slotFilter === f.key
                    ? "border-[#5566f6] bg-[#5566f6] text-white"
                    : "border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Landing Page Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#6f7282]">
              <Filter className="size-3.5 text-[#5566f6]" />
              <span>Посадочная:</span>
            </div>
            <select
              value={targetUrlFilter}
              onChange={(e) => {
                setTargetUrlFilter(e.target.value);
                if (e.target.value === "all") {
                  setTargetKeywordHint(null);
                }
              }}
              aria-label="Фильтр слотов по посадочной странице"
              className={`${SEO_INPUT_CLASS} !h-9 !w-64 !text-[12.5px]`}
            >
              <option value="all">Все посадочные ({slots.length})</option>
              {targetPageOptions.map(([path, count]) => (
                <option key={path} value={path}>
                  {path} ({count})
                </option>
              ))}
            </select>
            {targetUrlFilter !== "all" ? (
              <button
                type="button"
                onClick={() => {
                  setTargetUrlFilter("all");
                  setTargetKeywordHint(null);
                }}
                className={SEO_BTN_SM_CLASS}
                title="Показать слоты всех посадочных страниц"
              >
                <X className="size-3.5" />
                Все посадочные
              </button>
            ) : null}
          </div>
        </div>

        {/* Active Target Page Callout Banner (especially when navigating from Competitor Benchmark) */}
        {targetUrlFilter !== "all" ? (
          <div className="space-y-2.5 rounded-2xl border border-[#d8deff] bg-[#eef1ff]/75 px-4 py-3 text-[13px] text-[#0b1024]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Target className="mt-0.5 size-4 shrink-0 text-[#5566f6]" />
                <div>
                  <div className="font-semibold text-[#0b1024]">
                    Фильтр по посадочной:{" "}
                    <a
                      href={`https://wesetup.ru${targetUrlFilter}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#3848c7] underline-offset-2 hover:underline"
                    >
                      {targetUrlFilter}
                      <ExternalLink className="size-3" />
                    </a>
                    {targetKeywordHint ? (
                      <span className="ml-2 font-normal text-[#3c4053]">
                        (запрос: «<strong>{targetKeywordHint}</strong>»)
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#3c4053]">
                    {slotsForTargetFilter.length > 0
                      ? `В расписании найдено слотов для этой страницы: ${slotsForTargetFilter.length}. ИИ-агент автоматически проверяет посадочную и конкурентов по выбранному фильтру.`
                      : "В расписании эта посадочная ещё не назначена — ИИ-агент автоматически закрепляет её за ближайшим свободным слотом и запускает проверку."}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {slotsForTargetFilter[0] &&
                !isGglSlotReadyForApproval(slotsForTargetFilter[0]) ? (
                  <button
                    type="button"
                    disabled={busySlotId !== null}
                    onClick={() =>
                      void handlePrepareSlotNow(slotsForTargetFilter[0]!, false)
                    }
                    className={SEO_BTN_PRIMARY_CLASS}
                  >
                    {busySlotId === slotsForTargetFilter[0].id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Rocket className="size-4" />
                    )}
                    Проверить ИИ-агентом сейчас
                  </button>
                ) : null}
                {nextAssignableSlot ? (
                  <button
                    type="button"
                    disabled={busySlotId === nextAssignableSlot.id}
                    onClick={() =>
                      void handleAssignTargetToSlot(
                        nextAssignableSlot,
                        targetUrlFilter,
                        targetKeywordHint,
                        false,
                      )
                    }
                    className={
                      slotsForTargetFilter.length === 0
                        ? SEO_BTN_PRIMARY_CLASS
                        : SEO_BTN_OUTLINE_CLASS
                    }
                  >
                    {busySlotId === nextAssignableSlot.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Target className="size-4" />
                    )}
                    Назначить на слот{" "}
                    {formatRuShortDate(nextAssignableSlot.scheduledDate)}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setTargetUrlFilter("all")}
                  className={SEO_BTN_OUTLINE_CLASS}
                >
                  Показать все слоты ({slots.length})
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Step-by-Step AI Agent Progress Loader */}
        {agentRun ? (
          <div className="rounded-2xl border border-[#c7d2fe] bg-white px-4 py-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#0b1024]">
                {agentRun.active ? (
                  <Loader2 className="size-4 animate-spin text-[#5566f6]" />
                ) : agentRun.error ? (
                  <X className="size-4 text-[#b91c1c]" />
                ) : !agentRun.completedReady ? (
                  <CalendarClock className="size-4 text-[#6f7282]" />
                ) : (
                  <Check className="size-4 text-[#116b2a]" />
                )}
                <span>
                  {agentRun.active
                    ? `ИИ-агент проверяет фильтр ${agentRun.targetUrl} (${agentRun.elapsedSec} сек)…`
                    : agentRun.error
                      ? `Ошибка проверки ${agentRun.targetUrl} (${agentRun.elapsedSec} сек): ${agentRun.error}`
                      : agentRun.completedReady
                        ? `ИИ-агент завершил проверку ${agentRun.targetUrl} (${agentRun.elapsedSec} сек) — площадка-донор и статья готовы к подтверждению`
                        : `${t("reviewWaiting", { target: agentRun.targetUrl })} (${agentRun.elapsedSec} сек)`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAgentRun(null)}
                className="text-[11.5px] text-[#6f7282] hover:text-[#0b1024]"
              >
                Скрыть
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  idx: 0,
                  title: "1. Посадочная ссылка wesetup.ru",
                  desc: `Проверка ${agentRun.targetUrl} (200 OK, канонический URL без редиректов)`,
                },
                {
                  idx: 1,
                  title: "2. Сайт конкурента и Topvisor",
                  desc: `Сверка кластера «${agentRun.keyword ?? agentRun.targetUrl}» в Similarweb и позиций Я/G`,
                },
                {
                  idx: 2,
                  title: "3. Площадки-доноры GoGetLinks",
                  desc:
                    agentRun.statusMessage ??
                    "Отбор по TF/CF, Трасту и проверка тематики публикаций сайта-донора",
                },
                {
                  idx: 3,
                  title: "4. Анкор и черновик статьи / ТЗ",
                  desc: "Расчёт безопасного анкора (50/30/20) и подготовка материала",
                },
              ].map((step) => {
                const isDone =
                  !agentRun.error &&
                  (agentRun.completedReady || agentRun.stepIndex > step.idx);
                const isCurrent =
                  agentRun.active && agentRun.stepIndex === step.idx;
                const isFailed =
                  Boolean(agentRun.error && agentRun.stepIndex === step.idx);
                return (
                  <div
                    key={step.idx}
                    className={`rounded-xl border px-3 py-2 text-[11.5px] transition-colors ${
                      isFailed
                        ? "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]"
                        : isCurrent
                          ? "border-[#5566f6] bg-[#eef1ff]/80 text-[#0b1024]"
                          : isDone
                            ? "border-[#bbf7d0] bg-[#ecfdf5]/70 text-[#0b1024]"
                            : "border-[#ececf4] bg-[#fafbff] text-[#6f7282]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {isFailed ? (
                        <X className="size-3.5 shrink-0 text-[#b91c1c]" />
                      ) : isCurrent ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-[#5566f6]" />
                      ) : isDone ? (
                        <Check className="size-3.5 shrink-0 text-[#116b2a]" />
                      ) : (
                        <span className="inline-block size-2 rounded-full bg-[#c4c8db]" />
                      )}
                      <span className="truncate">{step.title}</span>
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        isFailed
                          ? "text-[#991b1b]"
                          : isCurrent
                            ? "text-[#3c4053]"
                            : "line-clamp-2 text-[#6f7282]"
                      }`}
                    >
                      {step.desc}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {filteredSlots.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-12 text-center text-[14px] text-[#6f7282]">
            {slots.length === 0
              ? "Слотов расписания пока нет. Создайте активный план закупок выше — крон и планировщик разложат календарь на 30 дней вперёд."
              : "В выбранном фильтре слотов нет."}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-3xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
            <table className="w-full min-w-[1040px] text-[13px]">
              <thead>
                <tr className="bg-[#fafbff] text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6f7282]">
                  <th className="px-4 py-3">Дата и план</th>
                  <th className="px-4 py-3">Статус</th>
                  <th className="px-4 py-3">Посадочная wesetup.ru и причина выбора</th>
                  <th className="px-4 py-3">Донор и метрики</th>
                  <th className="px-4 py-3">Формат, цена и контент</th>
                  <th className="sticky right-0 z-10 bg-[#fafbff] px-4 py-3 text-right shadow-[-8px_0_12px_-10px_rgba(11,16,36,0.25)]">Подтверждение</th>
                </tr>
              </thead>
              <tbody>
                {filteredSlots.map((slot) => {
                  const readyForApproval = isGglSlotReadyForApproval(slot);
                  const slotOrder = orderBySlotId.get(slot.id) ?? null;
                  const orderBadge = slotOrder ? formatOrderStatusBadge(slotOrder.status) : null;
                  const donorMetrics = parseSlotDonorMetrics(
                    slot.donorMetricsJson,
                  );
                  const donorFit = readDonorSiteFit(slot.donorMetricsJson, slot.targetUrl);
                  const awaitingDonorReview = !readyForApproval &&
                    getPlannerSlotCategory(slot, slotOrder) === "upcoming";
                  const statusBadge = formatSlotStatusBadge(awaitingDonorReview ? "preparing" : slot.status);
                  const alternatives = parseSlotAlternatives(slot.alternativeDonorsJson)
                    .flatMap((alt) => {
                      const fit = readDonorSiteFit(alt.metrics, slot.targetUrl);
                      return fit ? [{ ...alt, fit }] : [];
                    });
                  const topvisorSnap = parseTopvisorSnapshot(
                    slot.topvisorPosSnapshot,
                  );
                  const planCampaign = slot.plan?.campaignId
                    ? campaignById.get(slot.plan.campaignId)
                    : undefined;
                  const isWesetupSlot = planCampaign
                    ? planCampaign.isWesetup
                    : true;
                  const isBusy = busySlotId === slot.id;
                  // Nothing picked yet: the nightly planner fills the slot 7 days before its date.
                  const isEmptyFutureSlot =
                    slot.status === "planned" && !slot.donorSiteId && !isBusy;
                  const autoPickFrom = formatRuShortDate(
                    new Date(
                      new Date(slot.scheduledDate).getTime() - 7 * 24 * 60 * 60 * 1000,
                    ).toISOString(),
                  );
                  const canMutateSlot =
                    isWesetupSlot &&
                    slot.status !== "preparing" &&
                    slot.status !== "ordered" &&
                    slot.status !== "approved_sending";
                  const canApproveThisSlot =
                    isWesetupSlot &&
                    readyForApproval &&
                    viewer.canApproveWithinPlan;
                  const existingThread =
                    planCampaign?.isWesetup &&
                    slot.status === "pending_approval" &&
                    slot.donorSiteId
                      ? findSlotWebmasterThread({
                          threads,
                          gglCampaignId: planCampaign.gglCampaignId,
                          campaignId: planCampaign.id,
                          donorSiteId: slot.donorSiteId,
                          donorDomain: slot.donorDomain,
                        })
                      : null;

                  return (
                    <tr
                      key={slot.id}
                      id={`ggl-slot-${slot.id}`}
                      className={`border-t border-[#ececf4] align-top transition-colors hover:bg-[#fafbff]/60 ${
                        highlightSlotId === slot.id ? "bg-[#fff8e6]" : ""
                      }`}
                    >
                      {/* Date & plan */}
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-semibold text-[#0b1024]">
                          {formatRuShortDate(slot.scheduledDate)}
                        </div>
                        {slot.plan ? (
                          <div className="mt-0.5 max-w-[160px] truncate text-[11.5px] text-[#6f7282]">
                            {slot.plan.name}
                          </div>
                        ) : null}
                      </td>

                      {/* Status */}
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${badgeToneClass(
                            isEmptyFutureSlot ? "slate" : statusBadge.badgeTone,
                          )}`}
                        >
                          {isEmptyFutureSlot
                            ? "Пустой слот"
                            : awaitingDonorReview
                              ? t("pending")
                              : statusBadge.label}
                        </span>
                        {isEmptyFutureSlot ? (
                          <div className="mt-1 max-w-[210px] whitespace-normal text-[11.5px] leading-snug text-[#6f7282]">
                            Страницу, донора и статью планировщик подберёт сам с {autoPickFrom}. Пока ничего не происходит, деньги не тратятся.
                          </div>
                        ) : null}
                        {readyForApproval ? (
                          <div className="mt-1 max-w-[190px] whitespace-normal text-[11.5px] leading-snug text-[#6f7282]">
                            В GoGetLinks ещё ничего не отправлено — ждёт вашего решения справа
                          </div>
                        ) : null}
                        {slot.preflight || slot.autopilot ? (
                          <div className="whitespace-normal">
                            <SlotPreflightBadge
                              slot={slot}
                              onFix={(fix) => handleFix(slot, fix)}
                              onCancelAutopilot={() => void handleCancelAutopilot(slot)}
                            />
                          </div>
                        ) : null}
                        {orderBadge && slotOrder ? (
                          <div className="mt-1.5 space-y-1">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeToneClass(
                                orderBadge.badgeTone,
                              )}`}
                              title="Статус заявки в GoGetLinks"
                            >
                              GGL: {orderBadge.label}
                            </span>
                            {slotOrder.publishedUrl ? (
                              <a
                                href={slotOrder.publishedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex max-w-[190px] items-center gap-1 truncate text-[11.5px] font-medium text-[#3848c7] underline-offset-2 hover:underline"
                                title={slotOrder.publishedUrl}
                              >
                                <ExternalLink className="size-3 shrink-0" />
                                <span className="truncate">Ссылка на доноре</span>
                              </a>
                            ) : null}
                          </div>
                        ) : slot.status === "ordered" ? (
                          <div className="mt-1 max-w-[190px] whitespace-normal text-[11.5px] leading-snug text-[#6f7282]">
                            Ход заявки — во вкладке «Все закупки»
                          </div>
                        ) : null}
                        {slot.approvedByName ? (
                          <div className="mt-1 text-[11.5px] text-[#6f7282]">
                            Подтв.: {slot.approvedByName}
                          </div>
                        ) : null}
                      </td>

                      {/* Target URL & selection reason */}
                      <td className="max-w-[320px] px-4 py-3">
                        {slot.targetUrl ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <a
                              href={
                                slot.targetUrl.startsWith("http")
                                  ? slot.targetUrl
                                  : `https://wesetup.ru${slot.targetUrl}`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-[#3848c7] underline-offset-2 hover:underline"
                            >
                              {shortWesetupPath(slot.targetUrl)}
                              <ExternalLink className="size-3" />
                            </a>
                            {topvisorSnap.yandexPos !== null ||
                            topvisorSnap.googlePos !== null ? (
                              <span className="rounded-md bg-[#f4f4f8] px-1.5 py-0.5 text-[11px] text-[#3c4053]">
                                Я: {topvisorSnap.yandexPos ?? "—"} · G:{" "}
                                {topvisorSnap.googlePos ?? "—"}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[#9b9fb3]">
                            Ещё не выбрана — планировщик возьмёт страницу, которой ссылка нужнее всего
                          </span>
                        )}
                        {slot.targetKeyword ? (
                          <div className="mt-0.5 text-[12px] font-medium text-[#0b1024]">
                            Кластер: «{slot.targetKeyword}»
                          </div>
                        ) : null}
                        {slot.selectionReason ? (
                          <div
                            className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-[#6f7282]"
                            title={slot.selectionReason}
                          >
                            {slot.selectionReason}
                          </div>
                        ) : null}
                      </td>

                      {/* Donor & swap */}
                      <td className="px-4 py-3">
                        {slot.donorDomain && !awaitingDonorReview ? (
                          <div>
                            <a
                              href={`https://${slot.donorDomain}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[#0b1024] underline-offset-2 hover:underline"
                            >
                              {slot.donorDomain}
                              <ExternalLink className="size-3 text-[#6f7282]" />
                            </a>
                            <div className="mt-1 flex flex-wrap gap-1.5 text-[11.5px] text-[#6f7282]">
                              <span>
                                TF/CF:{" "}
                                <strong className="text-[#0b1024]">
                                  {donorMetrics.tf ?? "—"}/
                                  {donorMetrics.cf ?? "—"}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>
                                Траст:{" "}
                                <strong className="text-[#0b1024]">
                                  {donorMetrics.trust ?? "—"}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>
                                Трафик:{" "}
                                <strong className="text-[#0b1024]">
                                  {donorMetrics.dailyTraffic ?? "—"}/сут
                                </strong>
                              </span>
                            </div>
                            {donorFit ? (
                              <details className="group mt-1.5 text-[11.5px] text-[#6f7282]">
                                <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-lg border border-[#dcdfed] bg-[#fafbff] px-2 py-0.5 font-medium text-[#3c4053] hover:border-[#5566f6]/40">
                                  <span>{t(donorFit.level)}</span>
                                  <ChevronDown className="size-3 text-[#6f7282] transition-transform group-open:rotate-180" />
                                </summary>
                                <div className="mt-1.5 max-w-[280px] space-y-1 rounded-xl border border-[#ececf4] bg-[#fafbff] p-2.5">
                                  {donorFit.reviewReason ? (
                                    <p className="leading-snug text-[#3c4053]">
                                      {donorFit.reviewReason}
                                    </p>
                                  ) : null}
                                  {donorFit.publications.map((publication) => (
                                    <a
                                      key={publication.url}
                                      href={publication.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="block truncate text-[#3848c7] underline underline-offset-2"
                                      title={publication.title}
                                    >
                                      {publication.title}
                                    </a>
                                  ))}
                                </div>
                              </details>
                            ) : null}

                            {planCampaign?.isWesetup && slot.status === "pending_approval" && slot.donorSiteId ? (
                              <div className="mt-2">
                                {existingThread ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpToThread?.(
                                        existingThread.id,
                                        slot.donorDomain ?? undefined,
                                      )
                                    }
                                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 text-[12px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100/80"
                                    title={
                                      existingThread.lastMessagePreview
                                        ? `Последнее сообщение: ${existingThread.lastMessagePreview}`
                                        : "Открыть переписку с вебмастером во вкладке «Чаты»"
                                    }
                                  >
                                    <Check className="size-3.5 shrink-0 text-emerald-600" aria-hidden />
                                    <span>Написали вебмастеру</span>
                                    {existingThread.lastMessageAt ? (
                                      <span className="text-[11px] text-emerald-600/80">
                                        · {formatRuShortDate(existingThread.lastMessageAt)}
                                      </span>
                                    ) : null}
                                    {existingThread.unreadCount > 0 ? (
                                      <span className="rounded-full bg-[#5566f6] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                                        {existingThread.unreadCount}
                                      </span>
                                    ) : null}
                                  </button>
                                ) : (
                                  <WebmasterMessage
                                    key={slot.donorSiteId}
                                    slotId={slot.id}
                                    siteId={slot.donorSiteId}
                                    domain={slot.donorDomain}
                                    gglCampaignId={planCampaign.gglCampaignId}
                                    initialPmOpen={donorMetrics.pmOpen}
                                    userId={viewer.userId}
                                    articleTitle={slot.article?.title ?? null}
                                    gglArticleId={slot.article?.gglArticleId ?? null}
                                    placementFormat={slot.placementFormat}
                                    estimatedPriceRub={slot.estimatedPriceRub ?? slot.maxPriceRub}
                                    canApproveOrder={Boolean(readyForApproval && canApproveThisSlot)}
                                    onOpenChat={(threadId) => onJumpToThread?.(threadId, slot.donorDomain ?? undefined)}
                                    onSent={() => void onRefresh()}
                                  />
                                )}
                              </div>
                            ) : null}

                            {canMutateSlot && alternatives.length > 0 ? (
                              <div className="relative mt-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setDonorSwapMenuSlotId((curr) =>
                                      curr === slot.id ? null : slot.id,
                                    )
                                  }
                                  className={SEO_BTN_SM_CLASS}
                                >
                                  <Repeat className="size-3.5 text-[#5566f6]" />
                                  Сменить донора ({alternatives.length})
                                </button>
                                {donorSwapMenuSlotId === slot.id ? (
                                  <div className="absolute left-0 top-full z-20 mt-1 w-[270px] rounded-2xl border border-[#dcdfed] bg-white p-1.5 shadow-xl">
                                    <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#6f7282]">
                                      Резервные площадки в бюджете
                                    </div>
                                    {alternatives.map((alt) => (
                                      <button
                                        key={alt.siteId}
                                        type="button"
                                        onClick={() =>
                                          void handleSwapDonor(
                                            slot,
                                            alt.siteId,
                                          )
                                        }
                                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12px] hover:bg-[#f5f6ff]"
                                      >
                                        <div>
                                          <div className="font-medium text-[#0b1024]">
                                            {alt.domain}
                                          </div>
                                          <div className="text-[11px] text-[#6f7282]">
                                            TF/CF {alt.metrics.tf}/
                                            {alt.metrics.cf} · траф.{" "}
                                            {alt.metrics.dailyTraffic} · {t("trust", { value: String(alt.metrics.trust) })}
                                          </div>
                                          <div className="mt-1 text-[11px] text-[#6f7282]">
                                            <div className="font-medium">{t(alt.fit.level)}</div>
                                            {alt.fit.reviewReason ? <p>{alt.fit.reviewReason}</p> : null}
                                            {alt.fit.publications.map((publication) => (
                                              <div key={publication.url}>{publication.title}</div>
                                            ))}
                                          </div>
                                        </div>
                                        <span className="shrink-0 font-semibold text-[#3848c7]">
                                          {formatRub(alt.priceRub)}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="space-y-1 text-[11.5px] text-[#6f7282]">
                            {isBusy ? (
                              <div className="inline-flex items-center gap-1.5 font-medium text-[#3848c7]">
                                <Loader2 className="size-3.5 shrink-0 animate-spin text-[#5566f6]" />
                                <span>
                                  {agentRun?.slotId === slot.id && agentRun.statusMessage
                                    ? agentRun.statusMessage
                                    : "ИИ-агент проверяет посадочную, конкурента и доноров…"}
                                </span>
                              </div>
                            ) : (
                              <>
                                {agentRun?.slotId === slot.id && agentRun.error ? (
                                  <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-2 py-1 text-[11px] font-medium text-[#991b1b]">
                                    {agentRun.error}
                                  </div>
                                ) : (
                                  <div>
                                    {slot.targetUrl
                                      ? "Сайт-донор ещё не выбран: ИИ-агент проверит площадки под эту страницу"
                                      : "Сайт-донор ещё не выбран"}
                                  </div>
                                )}
                                {canMutateSlot &&
                                (slot.status === "planned" ||
                                  slot.status === "pending_approval") ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handlePrepareSlotNow(slot, false)
                                    }
                                    title="Не ждать даты: ИИ-агент сейчас выберет страницу, подберёт донора и напишет статью. Ничего не покупается — закупку вы подтвердите сами."
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#d8deff] bg-[#eef1ff] px-2 py-0.5 text-[11px] font-semibold text-[#3848c7] hover:bg-[#dfe5ff] disabled:opacity-50"
                                  >
                                    <Rocket className="size-3" />
                                    Подобрать сейчас
                                  </button>
                                ) : null}
                              </>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Format, price & article drawer trigger */}
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0b1024]">
                          {slot.estimatedPriceRub !== null && !awaitingDonorReview
                            ? formatRub(slot.estimatedPriceRub)
                            : `до ${formatRub(slot.maxPriceRub)}`}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[#6f7282]">
                          {slot.placementFormat
                            ? `${formatPlacementFormatLabel(slot.placementFormat)} · лимит ${formatRub(slot.maxPriceRub)}`
                            : "максимум за ссылку, формат выберется при подборе"}
                        </div>
                        {slot.anchor ? (
                          <div className="mt-1 text-[12px] text-[#3c4053]">
                            Анкор: «<strong>{slot.anchor}</strong>»{" "}
                            <span className="text-[11px] text-[#6f7282]">
                              ({formatAnchorKindLabel(slot.anchorKind)})
                            </span>
                          </div>
                        ) : null}
                        {slot.targetUrl || slot.article || slot.briefText ? (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDrawerSlotId(slot.id)}
                              className={SEO_BTN_SM_CLASS}
                            >
                              <FileText className="size-3.5 text-[#5566f6]" />
                              {slot.article ? "Статья / ТЗ" : "ТЗ / Анкор"}
                            </button>
                            {slot.article?.gglArticleId ? (
                              <span
                                className="inline-flex items-center rounded-full border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[10.5px] font-semibold text-[#116b2a]"
                                title={`Статья загружена в «Мои статьи» GoGetLinks (#${slot.article.gglArticleId})`}
                              >
                                · в GGL
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </td>

                      {/* Actions */}
                      <td className="sticky right-0 whitespace-nowrap bg-white px-4 py-3 text-right shadow-[-8px_0_12px_-10px_rgba(11,16,36,0.25)]">
                        <div className="flex flex-col items-end gap-1.5">
                          {readyForApproval ? (
                            canApproveThisSlot ? (
                              <>
                              <button
                                type="button"
                                disabled={isBusy}
                                title="Одним кликом: загрузим статью/ТЗ в GoGetLinks и отправим заявку вебмастеру. Деньги замораживаются в GGL."
                                onClick={() => void handleApproveSlot(slot)}
                                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#5566f6] px-3.5 text-[12.5px] font-medium text-white shadow-sm transition-colors hover:bg-[#4a5bf0] disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  <Check className="size-3.5" />
                                )}
                                Подтвердить закупку
                              </button>
                              <span className="max-w-[170px] whitespace-normal text-right text-[11px] leading-snug text-[#6f7282]">
                                Статья и ТЗ уйдут в GGL этим же кликом · заморозка до {formatRub(slot.maxPriceRub)}
                              </span>
                              </>
                            ) : (
                              <span
                                className="rounded-xl border border-[#dcdfed] bg-[#fafbff] px-2.5 py-1.5 text-[11.5px] text-[#6f7282]"
                                title="Подтверждение списаний доступно администратору платформы (или SEO-специалисту, если включено разрешение в настройках аккаунта)"
                              >
                                Ждёт подтв. админа
                              </span>
                            )
                          ) : null}

                          {canMutateSlot && slot.status !== "skipped" ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSkipSlot(slot)}
                              className={SEO_BTN_SM_CLASS}
                            >
                              <SkipForward className="size-3.5 text-[#6f7282]" />
                              Пропустить
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ArticleDrawer
        slot={drawerSlot}
        readOnly={!drawerSlot || drawerSlot.status === "ordered"}
        onClose={() => setDrawerSlotId(null)}
        onSaved={onRefresh}
      />
    </div>
  );
}
