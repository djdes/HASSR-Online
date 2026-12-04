"use client";

/**
 * «Загрузка из Меркурия» в журнале приёмки (спека mercury-journal-load-2026-12-04).
 *
 *   • `load` — ВСД точки документа, собранные в накладные: отметить накладную
 *     целиком или позиции → проверка при приёмке (всё «в порядке» по
 *     умолчанию, человек отмечает только отклонения) → «Внести в журнал»:
 *     строки ЭТОГО журнала, партии и, если руководство оставило галочку,
 *     гашение в Меркурии.
 *   • `pick` — один ВСД подставляет данные в окно новой строки
 *     (`MercuryRowSource`); такую строку сохраняет тот же серверный путь.
 */
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { AlertTriangle, ArrowLeft, CheckCircle2, FileCheck2, Info, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";

import { DateField } from "@/components/journals/journal-dialog-field";
import {
  JOURNAL_DIALOG_CONTENT_WIDE_CLASS,
  JOURNAL_DIALOG_FOOTER_CLASS,
  JOURNAL_DIALOG_HEADER_CLASS,
  JOURNAL_DIALOG_TITLE_CLASS,
} from "@/components/journals/journal-responsive";
import { TimeField, splitTimeValue } from "@/components/journals/time-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SEGMENT_ITEM_CLASS, SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { MERCURY_SETTINGS_HREF } from "@/lib/acceptance-sources";
import { localDayKey } from "@/lib/entry-defaults";
import { vsdFormFill, type LoadItemCheck, type LoaderVsd, type VsdFormFill, type Waybill } from "@/lib/mercury/journal-load";

/** Ответ `GET /api/journal-documents/[id]/mercury`. */
type LoaderState = {
  connected: boolean;
  canWithdraw: boolean;
  isManagement: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  demo: boolean;
  waybills: Waybill[];
};

type WaybillCheck = { deliveryDate: string; time: string; transportOk: boolean; documentsOk: boolean };
type ItemCheck = { temperature: string; packagingOk: boolean; organolepticOk: boolean; decision: "accept" | "reject"; reason: string };

const DEFAULT_ITEM_CHECK: ItemCheck = { temperature: "", packagingOk: true, organolepticOk: true, decision: "accept", reason: "" };

export type MercuryLoadResult = { count: number; withdrawn: boolean };

/** Отказ сервера: код (`already_loaded`, …), HTTP-статус и сколько строк успели внести. */
export class MercuryLoadFailure extends Error {
  constructor(
    readonly code: string | null,
    readonly status: number,
    readonly loaded = 0,
  ) {
    super(code ?? `HTTP ${status}`);
    this.name = "MercuryLoadFailure";
  }
}

type LoadRequestItem = { vetDocumentId: string; check: LoadItemCheck } | { vetDocumentId: string; row: unknown };

/** Предел API на запрос; каждый запрос — одна транзакция под блокировкой документа. */
const ITEMS_PER_REQUEST = 50;

/** «Внести в журнал». Бросает `MercuryLoadFailure` с кодом отказа. */
export async function postMercuryLoad(
  documentId: string,
  items: readonly LoadRequestItem[],
  withdraw: boolean,
): Promise<MercuryLoadResult> {
  let count = 0;
  let withdrawn = false;
  for (let start = 0; start < items.length; start += ITEMS_PER_REQUEST) {
    const response = await fetch(`/api/journal-documents/${documentId}/mercury`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: items.slice(start, start + ITEMS_PER_REQUEST), withdraw }),
    });
    const body = (await response.json().catch(() => null)) as { code?: unknown; loaded?: unknown; withdrawn?: unknown } | null;
    if (!response.ok) throw new MercuryLoadFailure(typeof body?.code === "string" ? body.code : null, response.status, count);
    count += Array.isArray(body?.loaded) ? body.loaded.length : 0;
    withdrawn = withdrawn || body?.withdrawn === true;
  }
  return { count, withdrawn };
}

/** Текст отказа на языке человека. */
export function useMercuryLoadErrorText(): (error: unknown) => string {
  const t = useTranslations("journalAcceptance.mercuryLoad");
  return (error) => {
    if (!(error instanceof MercuryLoadFailure)) return t("errors.generic");
    switch (error.code) {
      case "already_loaded":
        return t("errors.alreadyLoaded");
      case "not_found":
        return t("errors.notFound");
      case "reason_required":
        return t("reasonRequired");
      case "document_closed":
        return t("errors.documentClosed");
      case "not_connected":
        return t("errors.notConnected");
      case "forbidden":
        return t("errors.forbidden");
      default:
        return error.status === 402 ? t("errors.payment") : t("errors.generic");
    }
  };
}

function needsRemark(waybill: WaybillCheck, item: ItemCheck): boolean {
  return item.decision === "reject" || !item.packagingOk || !item.organolepticOk || !waybill.transportOk || !waybill.documentsOk;
}

function toLoadCheck(waybill: WaybillCheck, item: ItemCheck): LoadItemCheck {
  const { hour, minute } = splitTimeValue(waybill.time);
  const temperature = item.temperature.trim();
  const reason = needsRemark(waybill, item) ? item.reason.trim() : "";
  return {
    decision: item.decision,
    transportOk: waybill.transportOk,
    documentsOk: waybill.documentsOk,
    packagingOk: item.packagingOk,
    organolepticOk: item.organolepticOk,
    ...(waybill.deliveryDate ? { deliveryDate: waybill.deliveryDate } : {}),
    ...(hour ? { deliveryHour: hour, deliveryMinute: minute || "00" } : {}),
    ...(temperature ? { productTemperature: temperature.slice(0, 20) } : {}),
    ...(reason ? { reason: reason.slice(0, 1000) } : {}),
  };
}

function nowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** Время приёмки — «сейчас», если накладная сегодняшняя; за прошлый день его вводят сами. */
function defaultWaybillCheck(waybill: Waybill): WaybillCheck {
  const today = localDayKey();
  const deliveryDate = waybill.deliveryDate ?? today;
  return { deliveryDate, time: deliveryDate === today ? nowTime() : "", transportOk: true, documentsOk: true };
}

/** Выбор без ВСД, которых в новом списке уже нет (внесли с другого устройства). */
function keepListed(current: ReadonlySet<string>, waybills: readonly Waybill[]): ReadonlySet<string> {
  const listed = new Set(waybills.flatMap((waybill) => waybill.items.map((item) => item.id)));
  const next = new Set([...current].filter((id) => listed.has(id)));
  return next.size === current.size ? current : next;
}

const BODY_CLASS = "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-5";
const PRIMARY_CLASS =
  "h-10 gap-2 rounded-xl bg-[#5566f6] px-5 text-[14px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-60";
const SOFT_CLASS =
  "h-10 gap-2 rounded-xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] shadow-none hover:bg-[var(--app-veil-hover)]";
const REJECT_ON_CLASS = `${SEGMENT_ITEM_CLASS} bg-[var(--app-segment-pill,#ffffff)] text-[#a13a32] shadow-[0_1px_2px_rgba(11,16,36,0.06)]`;

function Notice(props: { tone: "info" | "error"; children: ReactNode }) {
  const error = props.tone === "error";
  return (
    <div
      role={error ? "alert" : undefined}
      className={`flex items-start gap-2.5 rounded-2xl px-4 py-3 text-[13px] leading-[1.5] ${
        error ? "bg-[#fff4f2] text-[#a13a32]" : "bg-[var(--app-veil)] text-[#3c4053]"
      }`}
    >
      {error ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0 text-[#5566f6]" />}
      <span className="min-w-0">{props.children}</span>
    </div>
  );
}

/** «Транспорт в порядке» и т. п.: галочка снята — отклонение, подпись статусным цветом. */
function OkCheck(props: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={`inline-flex cursor-pointer items-center gap-2 text-[13.5px] ${props.checked ? "text-[#3c4053]" : "text-[#a13a32]"}`}>
      <Checkbox checked={props.checked} onCheckedChange={(value) => props.onChange(value === true)} />
      {props.label}
    </label>
  );
}

export function MercuryLoadDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  /** `load` — строки в журнал; `pick` — данные одного ВСД в окно строки. */
  mode: "load" | "pick";
  connected: boolean;
  canWithdraw: boolean;
  onLoaded?: (result: MercuryLoadResult) => void;
  onPick?: (fill: VsdFormFill) => void;
}) {
  // Тело живёт, только пока окно открыто: каждое открытие — свежий список и выбор.
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <LoaderBody {...props} /> : null}
    </Dialog>
  );
}

function LoaderBody(props: Parameters<typeof MercuryLoadDialog>[0]) {
  const t = useTranslations("journalAcceptance.mercuryLoad");
  const tc = useTranslations("common");
  const format = useFormatter();
  // The device's zone: the window is client-only, and next-intl has no global zone here.
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow", []);
  const errorText = useMercuryLoadErrorText();
  const [state, setState] = useState<LoaderState | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [step, setStep] = useState<"choose" | "check">("choose");
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [waybillChecks, setWaybillChecks] = useState<Record<string, WaybillCheck>>({});
  const [itemChecks, setItemChecks] = useState<Record<string, ItemCheck>>({});
  const [withdraw, setWithdraw] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshPending, setRefreshPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showReasonErrors, setShowReasonErrors] = useState(false);
  const pick = props.mode === "pick";

  useEffect(() => {
    if (!props.connected) return;
    let cancelled = false;
    fetch(`/api/journal-documents/${props.documentId}/mercury`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new MercuryLoadFailure(null, response.status);
        return (await response.json()) as LoaderState;
      })
      .then(
        (next) => {
          if (cancelled) return;
          setState(next);
          setFailed(false);
          setSelected((current) => keepListed(current, next.waybills));
        },
        () => {
          if (!cancelled) setFailed(true);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [props.connected, props.documentId, reloads]);

  // Меркурий не успел ответить на «Обновить» — спросим список ещё раз чуть позже.
  useEffect(() => {
    if (!refreshPending) return;
    const timer = setTimeout(() => {
      setRefreshPending(false);
      setReloads((count) => count + 1);
    }, 5000);
    return () => clearTimeout(timer);
  }, [refreshPending]);

  const waybills = useMemo(() => state?.waybills ?? [], [state]);
  const chosen = useMemo(
    () =>
      waybills
        .map((waybill) => ({ ...waybill, items: waybill.items.filter((item) => selected.has(item.id)) }))
        .filter((waybill) => waybill.items.length > 0),
    [waybills, selected],
  );
  const canWithdraw = state?.canWithdraw ?? props.canWithdraw;
  const isManagement = state?.isManagement ?? props.canWithdraw;

  function dayLabel(day: string): string {
    return format.dateTime(new Date(`${day.slice(0, 10)}T00:00:00Z`), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    });
  }

  function itemDetails(item: LoaderVsd): string {
    return [
      item.volume != null ? `${format.number(item.volume)} ${item.unit ?? ""}`.trim() : null,
      item.batchNumber ? t("batch", { value: item.batchNumber }) : null,
      item.expiryDate ? t("expiry", { date: dayLabel(item.expiryDate) }) : null,
      item.number ? t("vsdNumber", { number: item.number }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function waybillLine(waybill: Waybill): string {
    return [
      waybill.waybillNumber ? t("waybillNumber", { number: waybill.waybillNumber }) : t("noWaybillNumber"),
      waybill.deliveryDate ? dayLabel(waybill.deliveryDate) : null,
      t("positions", { count: waybill.items.length }),
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function waybillCheckOf(waybill: Waybill): WaybillCheck {
    return waybillChecks[waybill.key] ?? defaultWaybillCheck(waybill);
  }

  function itemCheckOf(item: LoaderVsd): ItemCheck {
    return itemChecks[item.id] ?? DEFAULT_ITEM_CHECK;
  }

  function patchWaybill(waybill: Waybill, patch: Partial<WaybillCheck>) {
    setWaybillChecks((current) => ({ ...current, [waybill.key]: { ...(current[waybill.key] ?? defaultWaybillCheck(waybill)), ...patch } }));
  }

  function patchItem(item: LoaderVsd, patch: Partial<ItemCheck>) {
    setItemChecks((current) => ({ ...current, [item.id]: { ...(current[item.id] ?? DEFAULT_ITEM_CHECK), ...patch } }));
  }

  function toggleItem(id: string) {
    setSelected((current) => {
      if (pick) return new Set([id]);
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleWaybill(waybill: Waybill) {
    setSelected((current) => {
      const next = new Set(current);
      const all = waybill.items.every((item) => next.has(item.id));
      for (const item of waybill.items) {
        if (all) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  }

  function goToCheck() {
    // Умолчания фиксируем при входе в проверку: время «сейчас» не убегает при каждом рендере.
    setWaybillChecks((current) => {
      const next = { ...current };
      for (const waybill of chosen) next[waybill.key] ??= defaultWaybillCheck(waybill);
      return next;
    });
    setShowReasonErrors(false);
    setStep("check");
  }

  async function refresh() {
    setRefreshing(true);
    setRefreshPending(false);
    try {
      const response = await fetch("/api/mercury/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: props.documentId }),
      });
      const body = (await response.json().catch(() => null)) as { done?: unknown; code?: unknown } | null;
      if (!response.ok) {
        toast.error(
          response.status === 402 ? t("errors.payment") : body?.code === "not_connected" ? t("errors.notConnected") : t("errors.refreshFailed"),
        );
      } else if (body?.done === false) {
        setRefreshPending(true);
      }
    } catch {
      toast.error(t("errors.refreshFailed"));
    } finally {
      setRefreshing(false);
      setReloads((count) => count + 1);
    }
  }

  function submitPick() {
    const vsd = waybills.flatMap((waybill) => waybill.items).find((item) => selected.has(item.id));
    if (!vsd) return;
    props.onPick?.(vsdFormFill(vsd));
    props.onOpenChange(false);
  }

  async function submitLoad() {
    const entries = chosen.flatMap((waybill) => waybill.items.map((item) => ({ waybill, item })));
    if (entries.some(({ item }) => itemCheckOf(item).decision === "reject" && !itemCheckOf(item).reason.trim())) {
      setShowReasonErrors(true);
      toast.error(t("reasonRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const result = await postMercuryLoad(
        props.documentId,
        entries.map(({ waybill, item }) => ({
          vetDocumentId: item.id,
          check: toLoadCheck(waybillCheckOf(waybill), itemCheckOf(item)),
        })),
        canWithdraw && withdraw,
      );
      props.onLoaded?.(result);
      props.onOpenChange(false);
    } catch (error) {
      const loaded = error instanceof MercuryLoadFailure ? error.loaded : 0;
      if (loaded > 0) {
        props.onLoaded?.({ count: loaded, withdrawn: false });
        toast.error(t("partial", { error: errorText(error) }));
      } else {
        toast.error(errorText(error));
      }
      // Список изменился на сервере — показываем свежий.
      if (loaded > 0 || (error instanceof MercuryLoadFailure && (error.code === "already_loaded" || error.code === "not_found"))) {
        setStep("choose");
        setReloads((count) => count + 1);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function renderChoose() {
    if (!state) {
      return failed ? (
        <div className="space-y-3">
          <Notice tone="error">{t("loadFailed")}</Notice>
          <Button type="button" variant="ghost" className={SOFT_CLASS} onClick={() => setReloads((count) => count + 1)}>
            <RefreshCw className="size-4" />
            {t("retry")}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 py-6 text-[14px] text-[#6f7282]">
          <Loader2 className="size-4 animate-spin" />
          {t("loading")}
        </div>
      );
    }
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] text-[#6f7282]">
            {state.lastSyncAt
              ? t("synced", {
                  time: format.dateTime(new Date(state.lastSyncAt), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone }),
                })
              : t("neverSynced")}
          </span>
          <Button type="button" variant="ghost" className={SOFT_CLASS} disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {refreshing ? t("refreshing") : t("refresh")}
          </Button>
        </div>
        {state.demo ? <Notice tone="info">{t("demo")}</Notice> : null}
        {state.lastSyncError ? <Notice tone="error">{t("syncError", { error: state.lastSyncError })}</Notice> : null}
        {refreshPending ? <Notice tone="info">{t("refreshPending")}</Notice> : null}
        {waybills.length === 0 ? (
          <div className="rounded-2xl bg-[var(--app-veil)] px-5 py-6">
            <div className="text-[15px] font-semibold text-[#0b1024]">{t("emptyTitle")}</div>
            <p className="mt-1 text-[13.5px] leading-[1.55] text-[#6f7282]">{t("emptyText")}</p>
          </div>
        ) : (
          <>
            <p className="text-[13.5px] leading-[1.55] text-[#6f7282]">{pick ? t("pickIntro") : t("intro")}</p>
            <div className="space-y-3" role={pick ? "radiogroup" : undefined} aria-label={pick ? t("pickTitle") : undefined}>
              {waybills.map((waybill) => renderWaybill(waybill))}
            </div>
          </>
        )}
      </>
    );
  }

  function renderWaybill(waybill: Waybill) {
    const on = waybill.items.filter((item) => selected.has(item.id)).length;
    return (
      <section key={waybill.key} className="rounded-2xl bg-[var(--app-veil)] p-2 sm:p-3" data-testid="mercury-waybill">
        <div className="flex items-start gap-3 px-2 py-1.5">
          {pick ? null : (
            <Checkbox
              className="mt-1"
              aria-label={t("wholeWaybill")}
              checked={on === 0 ? false : on === waybill.items.length ? true : "indeterminate"}
              onCheckedChange={() => toggleWaybill(waybill)}
            />
          )}
          <WaybillTitle waybill={waybill} line={waybillLine(waybill)} overdueLabel={t("overdue")} noSupplier={t("noSupplier")} />
        </div>
        <ul className={pick ? "space-y-0.5" : "space-y-0.5 pl-6"}>
          {waybill.items.map((item) => {
            const active = selected.has(item.id);
            const summary = (
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-[#0b1024]">{item.productName || t("untitled")}</span>
                <span className="block text-[12.5px] leading-[1.5] text-[#6f7282]">{itemDetails(item)}</span>
              </span>
            );
            return (
              <li key={item.id}>
                {pick ? (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => toggleItem(item.id)}
                    className={`flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
                      active ? "bg-[var(--app-veil-hover)]" : "hover:bg-[var(--app-veil-hover)]"
                    }`}
                  >
                    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                      {active ? <CheckCircle2 className="size-4 text-[#5566f6]" /> : <span className="size-3 rounded-full bg-[var(--app-veil-hover)]" />}
                    </span>
                    {summary}
                  </button>
                ) : (
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl px-2 py-2 transition-colors duration-150 hover:bg-[var(--app-veil-hover)]">
                    <Checkbox className="mt-0.5" checked={active} onCheckedChange={() => toggleItem(item.id)} />
                    {summary}
                  </label>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  function renderCheck() {
    return (
      <>
        <p className="text-[13.5px] leading-[1.55] text-[#6f7282]">{t("checkIntro")}</p>
        {chosen.map((waybill) => {
          const check = waybillCheckOf(waybill);
          return (
            <section key={waybill.key} className="space-y-4 rounded-2xl bg-[var(--app-veil)] p-4" data-testid="mercury-check-waybill">
              <WaybillTitle waybill={waybill} line={waybillLine(waybill)} overdueLabel={t("overdue")} noSupplier={t("noSupplier")} />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <DateField label={t("acceptedDate")} value={check.deliveryDate} onChange={(value) => patchWaybill(waybill, { deliveryDate: value })} />
                <TimeField label={t("acceptedTime")} value={check.time} onChange={(value) => patchWaybill(waybill, { time: value })} />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <OkCheck label={t("transportOk")} checked={check.transportOk} onChange={(value) => patchWaybill(waybill, { transportOk: value })} />
                <OkCheck label={t("documentsOk")} checked={check.documentsOk} onChange={(value) => patchWaybill(waybill, { documentsOk: value })} />
              </div>
              <ul className="space-y-5">
                {waybill.items.map((item) => {
                  const itemCheck = itemCheckOf(item);
                  const reasonMissing = showReasonErrors && itemCheck.decision === "reject" && !itemCheck.reason.trim();
                  return (
                    <li key={item.id} className="space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        {/* A minimum width: on a phone the switch moves under the name instead of squeezing it. */}
                        <div className="min-w-[12rem] flex-1">
                          <div className="text-[14px] font-semibold text-[#0b1024]">{item.productName || t("untitled")}</div>
                          <div className="text-[12.5px] leading-[1.5] text-[#6f7282]">{itemDetails(item)}</div>
                        </div>
                        <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={item.productName || t("untitled")}>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={itemCheck.decision === "accept"}
                            className={segmentClass(itemCheck.decision === "accept")}
                            onClick={() => patchItem(item, { decision: "accept" })}
                          >
                            {t("accept")}
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={itemCheck.decision === "reject"}
                            className={itemCheck.decision === "reject" ? REJECT_ON_CLASS : segmentClass(false)}
                            onClick={() => patchItem(item, { decision: "reject" })}
                          >
                            {t("reject")}
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                        <label className="inline-flex items-center gap-2 text-[13.5px] text-[#3c4053]">
                          {t("temperature")}
                          <Input
                            value={itemCheck.temperature}
                            onChange={(event) => patchItem(item, { temperature: event.target.value })}
                            placeholder={t("temperaturePlaceholder")}
                            maxLength={20}
                            className="h-9 w-[88px] rounded-xl px-3 text-[13.5px]"
                          />
                        </label>
                        <OkCheck label={t("packagingOk")} checked={itemCheck.packagingOk} onChange={(value) => patchItem(item, { packagingOk: value })} />
                        <OkCheck label={t("organolepticOk")} checked={itemCheck.organolepticOk} onChange={(value) => patchItem(item, { organolepticOk: value })} />
                      </div>
                      {needsRemark(check, itemCheck) ? (
                        <label className="block space-y-1.5">
                          <span className="text-[13px] font-medium text-[#3c4053]">{t("reason")}</span>
                          <Input
                            value={itemCheck.reason}
                            onChange={(event) => patchItem(item, { reason: event.target.value })}
                            placeholder={t("reasonPlaceholder")}
                            maxLength={1000}
                            aria-invalid={reasonMissing || undefined}
                            className="h-10 rounded-xl px-3.5 text-[13.5px]"
                          />
                          {reasonMissing ? <span className="block text-[12.5px] text-[#a13a32]">{t("reasonRequired")}</span> : null}
                        </label>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {canWithdraw ? (
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3">
            <Checkbox className="mt-0.5" checked={withdraw} onCheckedChange={(value) => setWithdraw(value === true)} />
            <span className="text-[13.5px] font-medium text-[#0b1024]">
              {t("withdraw")}
              <span className="mt-0.5 block text-[12.5px] font-normal leading-[1.5] text-[#6f7282]">{t("withdrawHint")}</span>
            </span>
          </label>
        ) : (
          <Notice tone="info">{isManagement ? t("readOnlyHint") : t("staffHint")}</Notice>
        )}
      </>
    );
  }

  const count = selected.size;
  return (
    <DialogContent closeLabel={tc("close")} className={JOURNAL_DIALOG_CONTENT_WIDE_CLASS} data-testid="mercury-load-dialog">
      <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
        <DialogTitle className={JOURNAL_DIALOG_TITLE_CLASS}>{pick ? t("pickTitle") : t("title")}</DialogTitle>
      </DialogHeader>
      <div className={BODY_CLASS}>
        {!props.connected ? (
          <div className="space-y-3">
            <div className="text-[15px] font-semibold text-[#0b1024]">{t("notConnectedTitle")}</div>
            <p className="text-[14px] leading-[1.55] text-[#3c4053]">{t("notConnectedText")}</p>
            <Link
              href={MERCURY_SETTINGS_HREF}
              className="inline-flex h-10 items-center rounded-xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
            >
              {t("connect")}
            </Link>
          </div>
        ) : step === "choose" ? (
          renderChoose()
        ) : (
          renderCheck()
        )}
      </div>
      {props.connected ? (
        <div className={JOURNAL_DIALOG_FOOTER_CLASS}>
          {step === "check" ? (
            <>
              <Button type="button" variant="ghost" className={`${SOFT_CLASS} mr-auto`} disabled={submitting} onClick={() => setStep("choose")}>
                <ArrowLeft className="size-4" />
                {t("back")}
              </Button>
              <Button type="button" className={PRIMARY_CLASS} disabled={submitting || chosen.length === 0} onClick={() => void submitLoad()}>
                {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
                {submitting ? t("submitting") : t("submit")}
              </Button>
            </>
          ) : (
            <>
              {!pick && count > 0 ? <span className="mr-auto text-[13px] text-[#6f7282]">{t("selected", { count })}</span> : null}
              <Button type="button" variant="ghost" className={SOFT_CLASS} onClick={() => props.onOpenChange(false)}>
                {tc("cancel")}
              </Button>
              {pick ? (
                <Button type="button" className={PRIMARY_CLASS} disabled={count === 0} onClick={submitPick}>
                  {t("pick")}
                </Button>
              ) : (
                <Button type="button" className={PRIMARY_CLASS} disabled={count === 0} onClick={goToCheck}>
                  {t("next")}
                </Button>
              )}
            </>
          )}
        </div>
      ) : null}
    </DialogContent>
  );
}

function WaybillTitle(props: { waybill: Waybill; line: string; overdueLabel: string; noSupplier: string }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[15px] font-semibold text-[#0b1024]">{props.waybill.consignorName || props.noSupplier}</span>
        {props.waybill.overdue ? (
          <span className="rounded-full bg-[#fff4f2] px-2 py-0.5 text-[12px] font-medium text-[#a13a32]">{props.overdueLabel}</span>
        ) : null}
      </div>
      <div className="text-[13px] leading-[1.5] text-[#6f7282]">{props.line}</div>
    </div>
  );
}

export type RowVsdLink = { vetDocumentId: string; number: string | null };

/**
 * «Заполнить из Меркурия» в окне новой строки: выбрать ВСД → его данные в
 * поля формы, строка помечена «Из ВСД № N». Сохранение такой строки — через
 * загрузку в журнал (связь с ВСД, партия, без дубля).
 */
export function MercuryRowSource(props: {
  documentId: string;
  canWithdraw: boolean;
  link: RowVsdLink | null;
  withdraw: boolean;
  onWithdrawChange: (value: boolean) => void;
  onFill: (fill: VsdFormFill) => void;
  onDetach: () => void;
}) {
  const t = useTranslations("journalAcceptance.mercuryLoad");
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2" data-testid="mercury-row-source">
      {props.link ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3">
          <FileCheck2 className="size-4 shrink-0 text-[#5566f6]" />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-[#0b1024]">
              {props.link.number ? t("row.fromVsd", { number: props.link.number }) : t("row.fromVsdNoNumber")}
            </div>
            <div className="text-[12.5px] leading-[1.5] text-[#6f7282]">{t("row.attachedHint")}</div>
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={props.onDetach}
            className="h-9 gap-1.5 rounded-xl px-3 text-[13.5px] font-medium text-[#3848c7] shadow-none hover:bg-[var(--app-veil-hover)]"
          >
            <X className="size-4" />
            {t("row.detach")}
          </Button>
        </div>
      ) : (
        <Button type="button" variant="ghost" className={`${SOFT_CLASS} text-[#3848c7]`} onClick={() => setOpen(true)}>
          <FileCheck2 className="size-4" />
          {t("row.fill")}
        </Button>
      )}
      {props.link && props.canWithdraw ? (
        <label className="flex cursor-pointer items-center gap-2.5 px-1 text-[13.5px] text-[#3c4053]">
          <Checkbox checked={props.withdraw} onCheckedChange={(value) => props.onWithdrawChange(value === true)} />
          {t("row.withdraw")}
        </label>
      ) : null}
      <MercuryLoadDialog
        open={open}
        onOpenChange={setOpen}
        documentId={props.documentId}
        mode="pick"
        connected
        canWithdraw={props.canWithdraw}
        onPick={props.onFill}
      />
    </div>
  );
}
