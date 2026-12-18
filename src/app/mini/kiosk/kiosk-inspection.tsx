"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  CalendarRange,
  Delete,
  Download,
  ExternalLink,
  FileText,
  Lightbulb,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  NotebookPen,
  ShieldCheck,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { localDayKey } from "@/lib/entry-defaults";
import { saveBlob } from "@/lib/native-bridge";
import { useReachable } from "../_hooks/use-reachable";
import { kioskError, type KioskError } from "./kiosk-error-presentation";
import { useKioskRoster, type KioskRoster } from "./kiosk-roster";

/** Доступ проверяющему, выданный по ПИН: живёт на планшете, пока жива ссылка (не дольше 3 часов). */
type Grant = {
  token: string;
  url: string;
  qrSvg: string;
  expiresAt: string;
  objectName: string | null;
  openedBy: string;
  savedAt: number;
};

const GRANT_KEY = "wesetup.kiosk.inspection";
const GRANT_KEEP_MS = 3 * 60 * 60 * 1000;

function readGrant(): Grant | null {
  try {
    const raw = window.sessionStorage.getItem(GRANT_KEY);
    if (!raw) return null;
    const grant = JSON.parse(raw) as Grant;
    const until = Math.min(new Date(grant.expiresAt).getTime(), grant.savedAt + GRANT_KEEP_MS);
    if (!grant.token || !grant.qrSvg || !(until > Date.now())) {
      window.sessionStorage.removeItem(GRANT_KEY);
      return null;
    }
    return grant;
  } catch {
    return null;
  }
}

function storeGrant(grant: Grant | null) {
  try {
    if (grant) window.sessionStorage.setItem(GRANT_KEY, JSON.stringify(grant));
    else window.sessionStorage.removeItem(GRANT_KEY);
  } catch {
    // Не сохранили — после возврата с портала попросим ПИН ещё раз.
  }
}

type Preset = { key: "week" | "thisMonth" | "lastMonth" | "quarter"; from: string; to: string };

/** Быстрые периоды архива — как на сайте, по местным датам. */
function buildPresets(now = new Date()): Preset[] {
  const y = now.getFullYear();
  const m = now.getMonth();
  const day = (date: Date) => localDayKey(date);
  const quarter = Math.floor(m / 3) * 3;
  return [
    { key: "week", from: day(new Date(y, m, now.getDate() - 6)), to: day(now) },
    { key: "thisMonth", from: day(new Date(y, m, 1)), to: day(now) },
    { key: "lastMonth", from: day(new Date(y, m - 1, 1)), to: day(new Date(y, m, 0)) },
    { key: "quarter", from: day(new Date(y, quarter, 1)), to: day(now) },
  ];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

/**
 * «Пришла проверка» на общем планшете (владелец, 2026-12-15): тот же порядок,
 * что на сайте («Что делать сейчас»): ① проверить документы проверяющего,
 * ② показать QR, ③ записать посещение, ④ отдать журналы архивом. Шаги ②–④
 * открываются ПИН руководителя или заведующей (`/api/kiosk/inspection`):
 * доступ — к объекту планшета и на сутки.
 */
export function KioskInspection() {
  const t = useTranslations("miniKiosk");
  const tGuide = useTranslations("inspectionDay.guide");
  const locale = useLocale();
  const online = useReachable();
  const { roster, error } = useKioskRoster();
  const [grant, setGrant] = useState<Grant | null>(null);
  const [restored, setRestored] = useState(false);
  const [buildingId, setBuildingId] = useState<string | null>(null);
  const [picked, setPicked] = useState<KioskRoster["employees"][number] | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<KioskError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    setGrant(readGrant());
    setRestored(true);
  }, []);

  const points = useMemo(() => roster?.points ?? [], [roster]);
  const inspectors = useMemo(() => (roster?.employees ?? []).filter((e) => e.canOpenInspection && e.hasPin), [roster]);
  const chooseObject = points.length > 1;
  const objectId = chooseObject ? buildingId ?? points[0]?.id ?? null : null;

  function errorText(value: KioskError | null) {
    if (!value) return "";
    if (value.key === "errors.pinWrong") return t(value.key, { attempts: value.attempts });
    if (value.key === "errors.pinLocked") return t(value.key, { minutes: value.minutes });
    return t(value.key);
  }

  function closePin() {
    setPicked(null);
    setPin("");
    setPinError(null);
  }

  async function submitPin() {
    if (!picked || pin.length < 4 || submitting) return;
    setSubmitting(true);
    setPinError(null);
    try {
      const res = await fetch("/api/kiosk/inspection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: picked.id, pin, ...(objectId ? { buildingId: objectId } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<Grant> & { error?: string };
      if (!res.ok || !data.url || !data.token || !data.qrSvg || !data.expiresAt) {
        setPinError(kioskError(data.error ?? "Неверный ПИН"));
        setPin("");
        return;
      }
      const next: Grant = {
        token: data.token,
        url: data.url,
        qrSvg: data.qrSvg,
        expiresAt: data.expiresAt,
        objectName: data.objectName ?? null,
        openedBy: data.openedBy ?? picked.name,
        savedAt: Date.now(),
      };
      storeGrant(next);
      setGrant(next);
      closePin();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setPinError({ key: "errors.network" });
    } finally {
      setSubmitting(false);
    }
  }

  function finish() {
    storeGrant(null);
    setGrant(null);
    window.location.assign("/mini/kiosk");
  }

  const objectLabel = grant
    ? grant.objectName ?? (points.length === 1 ? points[0].name : t("home.allObjects"))
    : null;
  const until = grant
    ? new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(grant.expiresAt))
    : null;

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-4 sm:gap-5" data-kiosk-screen data-testid="kiosk-inspection-screen">
      <header className="text-center">
        <span className="mx-auto flex size-16 items-center justify-center rounded-[22px] bg-[#fff4e5] text-[#b25e00] sm:size-20">
          <ShieldCheck className="size-9 sm:size-11" aria-hidden />
        </span>
        <h1 className="mt-3 text-[30px] font-bold leading-tight tracking-[-0.01em] text-[var(--mini-text)] sm:text-[38px]">{t("inspectionPage.title")}</h1>
        <p className="mx-auto mt-2 max-w-[640px] text-[17px] leading-snug text-[var(--mini-text-muted)] sm:text-[19px]">{t("inspectionPage.lead")}</p>
        {roster ? (
          <p className="mt-2 text-[16px] font-semibold text-[var(--mini-text-secondary)] [overflow-wrap:anywhere] sm:text-[18px]">{roster.organization.name}</p>
        ) : null}
      </header>

      <Step n={1} title={tGuide("step1Title")}>
        <p className="text-[17px] leading-relaxed text-[var(--mini-text-secondary)] sm:text-[18px]">{tGuide("step1Body")}</p>
      </Step>

      {!restored || (!roster && !error) ? (
        <div className="flex justify-center py-8" role="status" aria-label={t("device.loading")}>
          <Loader2 className="size-8 animate-spin text-[var(--mini-accent)]" />
        </div>
      ) : !roster ? (
        <p className="rounded-[24px] bg-[var(--mini-surface-1)] px-5 py-5 text-center text-[17px] text-[var(--mini-text-muted)]" role="alert">
          {errorText(error)}
        </p>
      ) : grant ? (
        <>
          <Step n={2} title={tGuide("step2Title")} testId="kiosk-inspection-qr">
            <div className="flex flex-col items-center gap-5 md:flex-row md:items-center">
              <button
                type="button"
                onClick={() => setFullscreen(true)}
                aria-label={t("inspectionPage.fullscreen")}
                className="w-[240px] max-w-full shrink-0 rounded-[22px] bg-white p-3 sm:w-[260px] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
                // SVG строит сервер из нашего же адреса — не пользовательский ввод.
                dangerouslySetInnerHTML={{ __html: grant.qrSvg }}
              />
              <div className="flex w-full min-w-0 flex-col gap-3">
                <p className="text-[17px] leading-relaxed text-[var(--mini-text-secondary)]">{tGuide("step2Body")}</p>
                <p className="inline-flex items-start gap-2 text-[15px] font-medium text-[var(--mini-text-muted)] [overflow-wrap:anywhere]">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--mini-accent)]" aria-hidden />
                  {t("inspectionPage.scope", { object: objectLabel ?? "", until: until ?? "", name: grant.openedBy })}
                </p>
                <div className="grid gap-2 min-[480px]:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
                  <button type="button" onClick={() => setFullscreen(true)} className={PRIMARY_BTN} data-testid="kiosk-inspection-fullscreen">
                    <Maximize2 className="size-5" aria-hidden />
                    {t("inspectionPage.fullscreen")}
                  </button>
                  <button type="button" onClick={() => window.location.assign(grant.url)} className={SOFT_BTN} data-testid="kiosk-inspection-open">
                    <ExternalLink className="size-5" aria-hidden />
                    {t("inspectionPage.openHere")}
                  </button>
                </div>
              </div>
            </div>
          </Step>

          <Step n={3} title={tGuide("step3Title")}>
            <p className="text-[17px] leading-relaxed text-[var(--mini-text-secondary)]">{tGuide("step3Body")}</p>
            <button type="button" onClick={() => window.location.assign(`${grant.url}#visit`)} className={`${SOFT_BTN} mt-3 w-full sm:w-auto`} data-testid="kiosk-inspection-visit">
              <NotebookPen className="size-5" aria-hidden />
              {t("inspectionPage.addVisit")}
            </button>
          </Step>

          <Step n={4} title={tGuide("step4Title")} testId="kiosk-inspection-archive">
            <ArchiveStep token={grant.token} online={online} onExpired={() => {
              storeGrant(null);
              setGrant(null);
              toast.error(t("inspectionPage.expired"));
            }} />
          </Step>

          <button type="button" onClick={finish} className={`${GHOST_BTN} self-center`} data-testid="kiosk-inspection-finish">
            <Lock className="size-5" aria-hidden />
            {t("inspectionPage.finish")}
          </button>
        </>
      ) : (
        <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6" data-testid="kiosk-inspection-unlock">
          <h2 className="text-[22px] font-bold leading-snug text-[var(--mini-text)] sm:text-[24px]">{t("inspectionPage.unlockTitle")}</h2>
          <p className="mt-1 text-[16px] leading-snug text-[var(--mini-text-muted)] sm:text-[17px]">{t("inspectionPage.unlockLead")}</p>
          {!online ? (
            <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--mini-warn-soft)] px-4 py-3 text-[16px] font-medium text-[var(--mini-warn)]" role="alert">
              <WifiOff className="size-5 shrink-0" aria-hidden />
              {t("inspectionPage.needNetwork")}
            </p>
          ) : null}
          {chooseObject ? (
            <fieldset className="mt-4">
              <legend className="text-[15px] font-semibold uppercase tracking-[0.08em] text-[var(--mini-text-muted)]">{t("inspectionPage.object")}</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {points.map((point) => {
                  const active = point.id === objectId;
                  return (
                    <button
                      key={point.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setBuildingId(point.id)}
                      className={`mini-press flex min-h-14 items-start gap-2 rounded-2xl px-4 py-3 text-left text-[17px] font-semibold leading-snug [overflow-wrap:anywhere] ${
                        active ? "bg-[#5566f6] text-white" : "bg-[var(--mini-surface-2)] text-[var(--mini-text)]"
                      }`}
                    >
                      <MapPin className="mt-0.5 size-5 shrink-0" aria-hidden />
                      {point.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <div className="mt-4 grid gap-2 sm:grid-cols-2" data-testid="kiosk-inspection-list">
            {inspectors.length === 0 ? (
              <p className="col-span-full py-3 text-center text-[16px] leading-relaxed text-[var(--mini-text-muted)]">{t("inspection.empty")}</p>
            ) : (
              inspectors.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  disabled={!online}
                  onClick={() => setPicked(e)}
                  className="mini-press flex min-h-16 w-full items-center gap-3 rounded-2xl bg-[var(--mini-surface-2)] px-4 py-2 text-left disabled:opacity-50"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[17px] font-semibold text-white">{initials(e.name)}</span>
                  <span className="min-w-0">
                    <span className="block text-[18px] font-semibold leading-snug text-[var(--mini-text)] [overflow-wrap:anywhere]">{e.name}</span>
                    {e.positionTitle ? <span className="block text-[15px] text-[var(--mini-text-muted)] [overflow-wrap:anywhere]">{e.positionTitle}</span> : null}
                  </span>
                </button>
              ))
            )}
          </div>
          <p className="mt-3 text-center text-[15px] leading-relaxed text-[var(--mini-text-muted)]">{t("inspection.scope")}</p>
        </section>
      )}

      <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold uppercase tracking-[0.1em] text-[var(--mini-text-muted)]">
          <Lightbulb className="size-5 text-[var(--mini-accent)]" aria-hidden />
          {tGuide("tipsTitle")}
        </h2>
        <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {([1, 2, 3, 4] as const).map((n) => (
            <li key={n} className="relative pl-5 text-[16px] leading-relaxed text-[var(--mini-text-secondary)] before:absolute before:left-0 before:top-[0.6em] before:size-2 before:rounded-full before:bg-[var(--mini-accent)]">
              {tGuide(`tip${n}`)}
            </li>
          ))}
        </ul>
      </section>

      <Link href="/mini/kiosk" className={`${GHOST_BTN} self-center`} data-testid="kiosk-inspection-back">
        <ArrowLeft className="size-5" aria-hidden />
        {t("home.back")}
      </Link>

      <BottomSheet open={Boolean(picked)} onClose={closePin} title={picked ? picked.name : ""} subtitle={t("inspection.pinSubtitle")}>
        <PinPad
          pin={pin}
          error={pinError ? errorText(pinError) : null}
          submitting={submitting}
          submitLabel={t("inspection.submit")}
          resetLabel={t("pin.reset")}
          eraseLabel={t("pin.erase")}
          onDigit={(d) => {
            setPinError(null);
            setPin((p) => (p.length >= 6 ? p : p + d));
          }}
          onReset={() => setPin("")}
          onErase={() => setPin((p) => p.slice(0, -1))}
          onSubmit={() => void submitPin()}
        />
      </BottomSheet>

      {fullscreen && grant
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={tGuide("step2Title")}
              className="fixed inset-0 z-[120] flex flex-col items-center gap-3 overflow-y-auto overscroll-contain px-4 pb-[var(--mini-safe-b)] pt-[var(--mini-safe-t)]"
              // Белый всегда, и в тёмной теме: камера проверяющего должна прочитать код.
              style={{ background: "#ffffff" }}
              onClick={() => setFullscreen(false)}
            >
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                aria-label={t("inspectionPage.close")}
                className="inline-flex size-12 shrink-0 self-end items-center justify-center rounded-full bg-[#f1f1f4] text-[#3c4053]"
              >
                <X className="size-7" />
              </button>
              <div className="mt-auto w-[min(82vw,65dvh,620px)] max-w-full shrink-0 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: grant.qrSvg }} />
              <div className="mb-auto max-w-[min(100%,620px)] shrink-0 text-center text-[clamp(18px,4vw,24px)] font-bold leading-tight [overflow-wrap:anywhere]" style={{ color: "#0b1024" }}>
                {roster?.organization.name}
                {objectLabel ? (
                  <span className="mt-1 block text-[clamp(16px,3vw,19px)] font-semibold" style={{ color: "#3c4053" }}>
                    {objectLabel}
                  </span>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

const PRIMARY_BTN =
  "mini-press inline-flex min-h-14 min-w-0 items-center justify-center gap-2 rounded-2xl py-2 leading-snug [overflow-wrap:anywhere] [&>svg]:shrink-0 bg-[#5566f6] px-5 text-[17px] font-semibold text-white disabled:opacity-50";
const SOFT_BTN =
  "mini-press inline-flex min-h-14 min-w-0 items-center justify-center gap-2 rounded-2xl py-2 leading-snug [overflow-wrap:anywhere] [&>svg]:shrink-0 bg-[var(--mini-surface-2)] px-5 text-[17px] font-semibold text-[var(--mini-accent-ink)] disabled:opacity-50";
const GHOST_BTN =
  "mini-press inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-4 text-[16px] font-semibold text-[var(--mini-text-muted)]";

/** Шаг: крупная цифра и заголовок — человек видит порядок действий. */
function Step({ n, title, children, testId }: { n: number; title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6" data-inspection-step={n} data-testid={testId}>
      <div className="mb-3 flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[19px] font-bold tabular-nums text-white">{n}</span>
        <h2 className="min-w-0 text-[22px] font-bold leading-snug text-[var(--mini-text)] sm:text-[24px]">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** ④ «Отдайте документы»: период и архив журналов — ZIP или один PDF (как на сайте). */
function ArchiveStep({ token, online, onExpired }: { token: string; online: boolean; onExpired: () => void }) {
  const t = useTranslations("miniKiosk.inspectionPage");
  const tGuide = useTranslations("inspectionDay.guide");
  const presets = useMemo(() => buildPresets(), []);
  const [from, setFrom] = useState(presets[1].from);
  const [to, setTo] = useState(presets[1].to);
  const [busy, setBusy] = useState<"zip" | "pdf" | null>(null);

  async function download(format: "zip" | "pdf") {
    if (busy) return;
    if (!from || !to || from > to) {
      toast.error(t("dateOrder"));
      return;
    }
    setBusy(format);
    try {
      const query = new URLSearchParams({ t: token, from, to, ...(format === "pdf" ? { format: "pdf" } : {}) });
      const response = await fetch(`/api/kiosk/inspection/bundle?${query.toString()}`, { credentials: "same-origin" });
      if (response.status === 404 || response.status === 410) {
        onExpired();
        return;
      }
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || t("archiveFailed"));
      }
      const blob = await response.blob();
      // В браузере — скачивание, в приложении WeSetup — «Поделиться» (почта, мессенджер, файлы).
      await saveBlob(blob, `compliance-${from}__${to}.${format}`);
      toast.success(t("archiveReady", { count: response.headers.get("x-compliance-included") ?? "?" }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("archiveFailed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="text-[17px] leading-relaxed text-[var(--mini-text-secondary)]">{tGuide("step4Body")}</p>
      <div className="no-mobile-shrink mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {presets.map((preset) => {
          const active = preset.from === from && preset.to === to;
          return (
            <button
              key={preset.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setFrom(preset.from);
                setTo(preset.to);
              }}
              className={`mini-press min-h-12 rounded-2xl px-2 py-2 text-[16px] font-semibold leading-tight ${
                active ? "bg-[#5566f6] text-white" : "bg-[var(--mini-surface-2)] text-[var(--mini-text)]"
              }`}
            >
              {t(`presets.${preset.key}`)}
            </button>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
        <label className="grid min-w-0 grid-cols-1 gap-1 text-[15px] font-medium text-[var(--mini-text-muted)]">
          {t("from")}
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="mini-input" />
        </label>
        <label className="grid min-w-0 grid-cols-1 gap-1 text-[15px] font-medium text-[var(--mini-text-muted)]">
          {t("to")}
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="mini-input" />
        </label>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => void download("zip")} disabled={!online || busy !== null} className={PRIMARY_BTN} data-testid="kiosk-archive-zip">
          {busy === "zip" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Download className="size-5" aria-hidden />}
          {busy === "zip" ? t("archiveBusy") : t("archiveZip")}
        </button>
        <button type="button" onClick={() => void download("pdf")} disabled={!online || busy !== null} className={SOFT_BTN} data-testid="kiosk-archive-pdf">
          {busy === "pdf" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <FileText className="size-5" aria-hidden />}
          {busy === "pdf" ? t("archiveBusy") : t("archivePdf")}
        </button>
      </div>
      <p className="mt-3 flex items-start gap-2 text-[15px] leading-snug text-[var(--mini-text-muted)]">
        <CalendarRange className="mt-0.5 size-4 shrink-0" aria-hidden />
        {online ? t("archiveNote") : t("needNetwork")}
      </p>
    </div>
  );
}

/** Клавиши ПИН — крупные, как на QR-страницах. */
export function PinPad({
  pin,
  error,
  submitting,
  submitLabel,
  resetLabel,
  eraseLabel,
  onDigit,
  onReset,
  onErase,
  onSubmit,
}: {
  pin: string;
  error: string | null;
  submitting: boolean;
  submitLabel: string;
  resetLabel: string;
  eraseLabel: string;
  onDigit: (digit: string) => void;
  onReset: () => void;
  onErase: () => void;
  onSubmit: () => void;
}) {
  const key = "size-16 rounded-2xl text-[26px] font-semibold transition-transform active:scale-95 sm:size-20 sm:text-[30px]";
  return (
    <div className="flex flex-col items-center gap-4 pb-2">
      <div className="flex gap-3">
        {[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map((i) => (
          <span key={i} className={`size-4 rounded-full ${i < pin.length ? "bg-[#5566f6]" : "bg-[var(--app-border-strong,#dcdfed)]"}`} />
        ))}
      </div>
      {error ? (
        <p className="text-center text-[15px] font-medium text-[var(--app-warn-fg,#a13a32)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => onDigit(d)} className={`${key} bg-[var(--app-tint-indigo,#f5f6ff)] text-[var(--app-text,#0b1024)]`}>
            {d}
          </button>
        ))}
        <button type="button" onClick={onReset} className="size-16 rounded-2xl text-[15px] font-medium text-[var(--app-text-muted,#6f7282)] sm:size-20">
          {resetLabel}
        </button>
        <button type="button" onClick={() => onDigit("0")} className={`${key} bg-[var(--app-tint-indigo,#f5f6ff)] text-[var(--app-text,#0b1024)]`}>
          0
        </button>
        <button type="button" onClick={onErase} aria-label={eraseLabel} className="flex size-16 items-center justify-center rounded-2xl text-[var(--app-text-muted,#6f7282)] sm:size-20">
          <Delete className="size-6" />
        </button>
      </div>
      <button
        type="button"
        onClick={onSubmit}
        disabled={pin.length < 4 || submitting}
        className="mt-1 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-[14px] bg-[#5566f6] px-4 text-[17px] font-semibold text-white disabled:opacity-50"
      >
        {submitting ? <Loader2 className="size-5 animate-spin" /> : <ShieldCheck className="size-5" />} {submitLabel}
      </button>
    </div>
  );
}
