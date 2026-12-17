"use client";

import { useEffect, useMemo, useState } from "react";
import { Bot, CheckCheck, CircleAlert, CircleCheck, Inbox, Loader2, MessageCircle, Search, X } from "lucide-react";
import { toast } from "sonner";
import type { GglAutopilotConfig, GglAutopilotSlotState } from "@/lib/seo/gogetlinks-autopilot";
import type { PreflightCheck, PreflightFix } from "@/lib/seo/gogetlinks-preflight";
import { formatRub } from "@/lib/seo/gogetlinks-ui-format";
import {
  type GglOrderDto,
  type GglPlannedSlotDto,
  type GglThreadDto,
  type SeoLinksViewerCapabilities,
  SEO_BTN_SM_CLASS,
  SEO_CARD_CLASS,
  SEO_INPUT_CLASS,
} from "./types";

export type InboxTarget = "pending" | "orders" | "chats";

const FIX_LABEL: Record<PreflightFix, string> = {
  pick_donor: "Подобрать донора",
  open_article: "Открыть статью",
  regenerate_article: "Написать новую статью",
  swap_donor: "Сменить донора",
  top_up: "Пополнить баланс",
  open_campaign: "Открыть кампанию",
};

/** Block «Нужно ваше действие»: everything waiting on a human, one click away. */
export function PlannerInbox({
  slots,
  orders,
  threads,
  viewer,
  bulkBusy,
  onBulkApprove,
  onOpen,
}: {
  slots: GglPlannedSlotDto[];
  orders: GglOrderDto[];
  threads: GglThreadDto[];
  viewer: SeoLinksViewerCapabilities;
  bulkBusy: boolean;
  onBulkApprove: (slots: GglPlannedSlotDto[]) => void;
  onOpen: (target: InboxTarget) => void;
}) {
  const stats = useMemo(() => {
    const pending = slots.filter((slot) => slot.status === "pending_approval" && slot.preflight);
    const ready = pending.filter((slot) => slot.preflight?.ready && slot.autopilot?.status !== "scheduled");
    const broken = pending.filter((slot) => !slot.preflight?.ready);
    const scheduled = slots.filter((slot) => slot.autopilot?.status === "scheduled");
    return {
      ready,
      readySum: ready.reduce((sum, slot) => sum + (slot.preflight?.priceRub ?? 0), 0),
      broken,
      scheduled,
      onCheck: orders.filter((order) => order.status === "on_check" && order.campaign?.isWesetup !== false).length,
      replies: threads.filter((thread) => thread.needsReply && thread.campaign?.isWesetup !== false).length,
    };
  }, [slots, orders, threads]);

  const nothing = !stats.ready.length && !stats.broken.length && !stats.onCheck && !stats.replies && !stats.scheduled.length;

  return (
    <section className={SEO_CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
          <Inbox className="size-4 text-[#5566f6]" />
          Нужно ваше действие
        </div>
        {stats.ready.length > 0 && viewer.canApproveWithinPlan ? (
          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => onBulkApprove(stats.ready)}
            title="Отправить в GoGetLinks все слоты, прошедшие проверку перед закупкой. Деньги замораживаются в GGL."
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#116b2a] px-3.5 text-[12.5px] font-medium text-white shadow-sm hover:bg-[#0e5a23] disabled:opacity-50"
          >
            {bulkBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCheck className="size-3.5" />}
            Подтвердить все готовые · {stats.ready.length} на {formatRub(stats.readySum)}
          </button>
        ) : null}
      </div>
      {nothing ? (
        <p className="mt-2 text-[13px] text-[#6f7282]">Сейчас ничего не ждёт вас — планировщик работает сам.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <InboxChip tone="green" visible={stats.ready.length > 0} onClick={() => onOpen("pending")}>
            🟢 Готовы к закупке: {stats.ready.length}
          </InboxChip>
          <InboxChip tone="red" visible={stats.broken.length > 0} onClick={() => onOpen("pending")}>
            🔴 Нужно поправить: {stats.broken.length}
          </InboxChip>
          <InboxChip tone="blue" visible={stats.scheduled.length > 0} onClick={() => onOpen("pending")}>
            🤖 Автопилот купит: {stats.scheduled.length}
          </InboxChip>
          <InboxChip tone="blue" visible={stats.onCheck > 0} onClick={() => onOpen("orders")}>
            <Search className="size-3.5" /> Принять размещение: {stats.onCheck}
          </InboxChip>
          <InboxChip tone="blue" visible={stats.replies > 0} onClick={() => onOpen("chats")}>
            <MessageCircle className="size-3.5" /> Ответить вебмастерам: {stats.replies}
          </InboxChip>
        </div>
      )}
    </section>
  );
}

function InboxChip({ tone, visible, onClick, children }: { tone: "green" | "red" | "blue"; visible: boolean; onClick: () => void; children: React.ReactNode }) {
  if (!visible) return null;
  const toneClass = tone === "green"
    ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#116b2a]"
    : tone === "red"
      ? "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]"
      : "border-[#d8deff] bg-[#eef1ff] text-[#3848c7]";
  return (
    <button type="button" onClick={onClick} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold hover:opacity-85 ${toneClass}`}>
      {children}
    </button>
  );
}

/** 🟢/🔴 pre-purchase check under the slot status, with the button that fixes each problem. */
export function SlotPreflightBadge({
  slot,
  onFix,
  onCancelAutopilot,
}: {
  slot: GglPlannedSlotDto;
  onFix: (fix: PreflightFix) => void;
  onCancelAutopilot: () => void;
}) {
  const [open, setOpen] = useState(false);
  const preflight = slot.preflight;
  const auto = slot.autopilot;
  return (
    <div className="mt-1.5 space-y-1">
      {auto ? <AutopilotLine state={auto} onCancel={onCancelAutopilot} /> : null}
      {preflight ? (
        preflight.ready ? (
          <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#116b2a]">
            <CircleCheck className="size-3.5" /> Можно покупать
          </button>
        ) : (
          <div className="space-y-1">
            {preflight.checks.filter((check) => !check.ok).map((check) => (
              <FailedCheck key={check.key} check={check} onFix={onFix} />
            ))}
            <button type="button" onClick={() => setOpen((v) => !v)} className="text-[11px] text-[#6f7282] underline">
              {open ? "Скрыть проверку" : "Вся проверка"}
            </button>
          </div>
        )
      ) : null}
      {open && preflight ? (
        <ul className="space-y-0.5 text-[11px] text-[#3c4053]">
          {preflight.checks.map((check) => (
            <li key={check.key}>{check.ok ? "✓" : "✗"} {check.label}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FailedCheck({ check, onFix }: { check: PreflightCheck; onFix: (fix: PreflightFix) => void }) {
  return (
    <div className="max-w-[230px] rounded-lg border border-[#fecaca] bg-[#fef2f2] px-2 py-1 text-[11px] leading-snug text-[#991b1b]">
      <div className="flex items-start gap-1">
        <CircleAlert className="mt-px size-3 shrink-0" />
        <span>{check.label}</span>
      </div>
      {check.fix ? (
        <button type="button" onClick={() => onFix(check.fix!)} className="mt-1 rounded-md border border-[#fca5a5] bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-[#991b1b] hover:bg-[#fff5f5]">
          {FIX_LABEL[check.fix]}
        </button>
      ) : null}
    </div>
  );
}

function AutopilotLine({ state, onCancel }: { state: GglAutopilotSlotState; onCancel: () => void }) {
  const at = new Date(state.buyAfter).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (state.status === "scheduled") {
    return (
      <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#d8deff] bg-[#eef1ff] px-2 py-1 text-[11px] font-medium text-[#3848c7]">
        <Bot className="size-3.5" /> Автопилот купит {at}
        <button type="button" onClick={onCancel} className="inline-flex items-center gap-0.5 rounded border border-[#c7cff9] bg-white px-1 text-[10.5px] font-semibold hover:bg-[#f5f7ff]">
          <X className="size-3" /> Отменить
        </button>
      </div>
    );
  }
  if (state.status === "bought") return null;
  return (
    <div className="max-w-[230px] text-[11px] text-[#6f7282]">
      <Bot className="mr-1 inline size-3.5" />
      {state.status === "cancelled" ? "Автопокупка отменена" : state.note ?? "Автопилот не купил"}
    </div>
  );
}

/** Autopilot settings: limits, delay before purchase. Off by default. */
export function AutopilotSettings({ viewer, onChanged }: { viewer: SeoLinksViewerCapabilities; onChanged: () => void }) {
  const [config, setConfig] = useState<GglAutopilotConfig | null>(null);
  const [draft, setDraft] = useState({ monthlyBudgetRub: "", maxPriceRub: "", maxPerDay: "2", delayHours: "2" });
  const [saving, setSaving] = useState(false);
  const canEdit = viewer.isPlatformAdmin || viewer.isSuperadmin;

  useEffect(() => {
    let alive = true;
    void fetch("/api/root/gogetlinks/autopilot")
      .then((r) => r.json())
      .then((data: { config?: GglAutopilotConfig }) => {
        if (!alive || !data.config) return;
        setConfig(data.config);
        setDraft({
          monthlyBudgetRub: data.config.monthlyBudgetRub ? String(data.config.monthlyBudgetRub) : "",
          maxPriceRub: data.config.maxPriceRub ? String(data.config.maxPriceRub) : "",
          maxPerDay: String(data.config.maxPerDay),
          delayHours: String(data.config.delayHours),
        });
      })
      .catch(() => null);
    return () => { alive = false; };
  }, []);

  async function save(enabled: boolean) {
    setSaving(true);
    try {
      const response = await fetch("/api/root/gogetlinks/autopilot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          monthlyBudgetRub: Number(draft.monthlyBudgetRub) || 0,
          maxPriceRub: Number(draft.maxPriceRub) || 0,
          maxPerDay: Number(draft.maxPerDay) || 1,
          delayHours: Number(draft.delayHours) || 0,
        }),
      });
      const data = (await response.json().catch(() => null)) as { config?: GglAutopilotConfig; error?: string } | null;
      if (!response.ok || !data?.config) throw new Error(data?.error ?? "Не удалось сохранить автопилот");
      setConfig(data.config);
      toast.success(enabled ? "Автопилот включён" : "Автопилот выключен");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка сохранения");
    } finally {
      setSaving(false);
    }
  }

  if (!config) return null;
  const field = (key: keyof typeof draft, label: string, hint: string) => (
    <label className="flex flex-col gap-1 text-[12px] text-[#3c4053]">
      <span className="font-medium">{label}</span>
      <input
        type="number"
        min={0}
        inputMode="numeric"
        value={draft[key]}
        disabled={!canEdit || saving}
        onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
        className={`${SEO_INPUT_CLASS} !h-9 !w-36 !text-[12.5px]`}
      />
      <span className="text-[11px] text-[#6f7282]">{hint}</span>
    </label>
  );

  return (
    <section className={SEO_CARD_CLASS}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
            <Bot className="size-4 text-[#5566f6]" />
            Автопилот закупок · {config.enabled ? <span className="text-[#116b2a]">включён</span> : "выключен"}
          </div>
          <p className="mt-0.5 max-w-[640px] text-[13px] text-[#6f7282]">
            В день слота автопилот берёт только 🟢 слоты, пишет в Telegram «куплю через N ч» с кнопкой «Отменить» и после паузы отправляет заявку.
            Бюджет месяца считается вместе с уже сделанными закупками.
          </p>
          {config.enabled && config.enabledByName ? (
            <p className="mt-0.5 text-[11.5px] text-[#6f7282]">Покупает от имени: {config.enabledByName}</p>
          ) : null}
        </div>
        {canEdit ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save(!config.enabled)}
            className={config.enabled
              ? SEO_BTN_SM_CLASS
              : "inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#5566f6] px-3.5 text-[12.5px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-50"}
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
            {config.enabled ? "Выключить" : "Включить автопилот"}
          </button>
        ) : (
          <span className="text-[11.5px] text-[#6f7282]">Включает администратор платформы</span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-4">
        {field("monthlyBudgetRub", "Бюджет на месяц, ₽", "потолок всех закупок месяца")}
        {field("maxPriceRub", "Цена ссылки до, ₽", "дороже — только вручную")}
        {field("maxPerDay", "Ссылок в день", "не больше")}
        {field("delayHours", "Пауза перед покупкой, ч", "время отменить")}
        {canEdit && config.enabled ? (
          <button type="button" disabled={saving} onClick={() => void save(true)} className={SEO_BTN_SM_CLASS}>
            Сохранить лимиты
          </button>
        ) : null}
      </div>
    </section>
  );
}
