"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Check, Clapperboard, Copy, Download, ExternalLink, Link2, RefreshCw, Rocket, Save, Sparkles, Unplug, XCircle } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import type { WeeklyVideoView, loadWeeklyVideoView } from "@/lib/weekly-video/service.server";
import { videoViewModel, type PlatformViewModel } from "@/lib/weekly-video/view";

type PageView = Awaited<ReturnType<typeof loadWeeklyVideoView>>;

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6";
const BTN_SMALL =
  "inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-50";
const BTN_PRIMARY =
  "inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#5566f6] px-3.5 text-[13px] font-semibold text-white shadow-[0_8px_20px_-10px_rgba(85,102,246,0.8)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-50";
const BTN_DANGER = "text-[#a13a32] hover:!border-[#a13a32]/40 hover:!bg-[#fff4f2]";
const INPUT =
  "w-full rounded-xl border border-[#dcdfed] bg-white px-3 py-2 text-[13.5px] text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:bg-[#f7f7fb]";

const STATUS_TONE: Record<string, string> = {
  queued: "bg-[#f5f6ff] text-[#3848c7]",
  script: "bg-[#eef1ff] text-[#3848c7]",
  render: "bg-[#eef1ff] text-[#3848c7]",
  rendering: "bg-[#eef1ff] text-[#3848c7]",
  review: "bg-[#fff8eb] text-[#8a5a00]",
  publishing: "bg-[#eef1ff] text-[#3848c7]",
  published: "bg-[#ecfdf5] text-[#116b2a]",
  failed: "bg-[#fff4f2] text-[#a13a32]",
  cancelled: "bg-[#f4f4f8] text-[#6f7282]",
};
const PLATFORM_TONE: Record<string, string> = {
  published: "bg-[#ecfdf5] text-[#116b2a]",
  forcedPrivate: "bg-[#fff8eb] text-[#8a5a00]",
  needsLogin: "bg-[#fff8eb] text-[#8a5a00]",
  uncertain: "bg-[#fff8eb] text-[#8a5a00]",
  failed: "bg-[#fff4f2] text-[#a13a32]",
};

const RUTUBE_LOGIN_COMMAND = String.raw`C:\www\api-anything\api-anything.cmd login rutube.ru`;
const NEEDS_ATTENTION = ["review", "failed", "publishing"];
const POLL_MS = 8000;

async function callJson<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Error");
  return data;
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Ключи из videoViewModel приходят с префиксом `weeklyVideo.` — отрезаем под useTranslations("weeklyVideo"). */
const local = (key: string) => key.replace(/^weeklyVideo\./, "");

function Pill({ tone, children }: { tone?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium", tone ?? "bg-[#f4f4f8] text-[#6f7282]")}>{children}</span>;
}

/**
 * ROOT → «Каналы Telegram и MAX» → «Видео»: еженедельное видео о сервисе.
 * Сценарий пишет ИИ, видео собирает агент на ПК; публикует только нажатие «Опубликовать».
 */
export function VideoPanel({ initial }: { initial: PageView }) {
  const router = useRouter();
  const t = useTranslations("weeklyVideo") as unknown as Translate;
  const locale = useLocale();
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = useMemo(() => {
    const attention = view.past.filter((row) => NEEDS_ATTENTION.includes(row.status));
    return [...(view.current ? [view.current] : []), ...attention];
  }, [view]);
  const history = view.past.filter((row) => !rows.includes(row));
  const polling = rows.some((row) => videoViewModel(row).busy);

  const apply = useCallback((next: PageView) => setView(next), []);

  const refresh = useCallback(async () => {
    try {
      apply(await callJson<PageView>("/api/root/weekly-video", "GET"));
    } catch {
      // следующий опрос повторит
    }
  }, [apply]);

  // Пока выпуск в работе (ИИ, агент, загрузка) — подтягиваем состояние.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshRef.current();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling]);

  // Возврат с OAuth YouTube: ?tab=video&youtube=connected|error&youtubeError=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("youtube");
    if (!outcome) return;
    if (outcome === "connected") toast.success(t("youtubeConnectedToast"));
    else if (outcome === "error") toast.error(t("youtubeErrorToast", { error: params.get("youtubeError") ?? "" }));
    params.delete("youtube");
    params.delete("youtubeError");
    const query = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    void refreshRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- один раз при открытии страницы
  }, []);

  async function run<T>(name: string, task: () => Promise<T>, onDone?: (data: T) => void) {
    setBusy(name);
    try {
      const data = await task();
      onDone?.(data);
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const toggle = () =>
    run(
      "toggle",
      () => callJson<PageView>("/api/root/weekly-video", "PATCH", { enabled: !view.settings.enabled }),
      (data) => {
        apply(data);
        toast.success(t(data.settings.enabled ? "toggleOn" : "toggleOff"));
      },
    );

  const build = () =>
    run(
      "build",
      () => callJson<{ rebuilt: boolean; view: PageView }>("/api/root/weekly-video", "POST"),
      (data) => {
        apply(data.view);
        toast.success(t(data.rebuilt ? "buildRestarted" : "buildStarted"));
      },
    );

  const act = (id: string, action: string, success?: string) =>
    run(
      `${id}:${action}`,
      () => callJson<PageView>(`/api/root/weekly-video/${id}`, "POST", { action }),
      (data) => {
        apply(data);
        if (success) toast.success(t(success));
      },
    );

  const saveFields = (id: string, patch: unknown) =>
    run(
      `${id}:save`,
      () => callJson<PageView>(`/api/root/weekly-video/${id}`, "PATCH", patch),
      (data) => {
        apply(data);
        toast.success(t("saved"));
      },
    );

  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

  return (
    <section className={CARD} data-weekly-video>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
              <Clapperboard className="size-5" />
            </span>
            <h2 className="text-[18px] font-semibold text-[#0b1024]">{t("title")}</h2>
          </div>
          <p className="mt-2 max-w-[640px] text-[13.5px] leading-relaxed text-[#6f7282]">{t("description")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={view.settings.enabled}
            disabled={busy !== null}
            onClick={toggle}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-xl px-3 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
              view.settings.enabled ? "border border-[#5566f6]/30 bg-[#eef1ff] text-[#3848c7] hover:bg-[#e4e8ff]" : "border border-[#dcdfed] bg-white text-[#0b1024] hover:bg-[#f5f6ff]",
            )}
          >
            <span className={cn("size-2 rounded-full", view.settings.enabled ? "bg-[#5566f6]" : "bg-[#9b9fb3]")} />
            {t("weeklySwitch")}: {t(view.settings.enabled ? "on" : "off")}
          </button>
          <button type="button" className={BTN_PRIMARY} disabled={busy !== null} onClick={build}>
            {busy === "build" ? <RefreshCw className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {t("build")}
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-4 py-5 text-center text-[13px] text-[#6f7282]">
          {t(view.settings.enabled ? "emptyEnabled" : "emptyDisabled")}
        </p>
      ) : (
        rows.map((row) => (
          <VideoCard
            key={`${row.id}:${row.status}:${row.title ?? ""}:${row.description ?? ""}`}
            row={row}
            connected={view.connected}
            busy={busy}
            t={t}
            onAction={act}
            onSave={saveFields}
          />
        ))
      )}

      <Connections view={view} busy={busy} t={t} when={when} run={run} refresh={refresh} />

      {history.length > 0 ? (
        <details className="mt-5">
          <summary className="cursor-pointer text-[13px] font-medium text-[#3848c7]">{t("history", { count: history.length })}</summary>
          <ul className="mt-3 space-y-2">
            {history.map((item) => {
              const vm = videoViewModel(item);
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#ececf4] px-4 py-2.5 text-[13px]">
                  <span className="tabular-nums text-[#6f7282]">{item.weekKey}</span>
                  <span className="font-medium text-[#0b1024]">{item.title ?? item.topicTitle}</span>
                  <Pill tone={STATUS_TONE[item.status]}>{t(local(vm.statusKey))}</Pill>
                  {[
                    { name: "YouTube", model: vm.youtube },
                    { name: "Rutube", model: vm.rutube },
                  ].map(({ name, model }) =>
                    model?.href ? (
                      <a key={name} href={model.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#3848c7] hover:underline">
                        {name} <ExternalLink className="size-3" />
                      </a>
                    ) : null,
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

// ─────────────────────────────── карточка выпуска ───────────────────────────────

type SlideDraft = { heading: string; body: string; bullets: string; stat: string; say: string };

function VideoCard({
  row,
  connected,
  busy,
  t,
  onAction,
  onSave,
}: {
  row: WeeklyVideoView;
  connected: { youtube: boolean; rutube: boolean };
  busy: string | null;
  t: Translate;
  onAction: (id: string, action: string, success?: string) => Promise<void>;
  onSave: (id: string, patch: unknown) => Promise<void>;
}) {
  const vm = videoViewModel({ ...row, connected });
  const [confirm, setConfirm] = useState<null | "publish" | "rebuild" | "newScript" | "cancel" | "reupload">(null);
  const slides = useMemo(() => row.script?.slides ?? [], [row.script]);
  const original = useMemo<SlideDraft[]>(
    () => slides.map((s) => ({ heading: s.heading, body: s.body ?? "", bullets: (s.bullets ?? []).join("\n"), stat: s.stat ?? "", say: s.say })),
    [slides],
  );
  const [title, setTitle] = useState(row.title ?? "");
  const [description, setDescription] = useState(row.description ?? "");
  const [tags, setTags] = useState(row.tags.join(", "));
  const [draft, setDraft] = useState<SlideDraft[]>(original);

  const parsedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
  const fieldsDirty = title !== (row.title ?? "") || description !== (row.description ?? "") || parsedTags.join("\u0000") !== row.tags.join("\u0000");
  const slidesDirty = draft.some((d, i) => JSON.stringify(d) !== JSON.stringify(original[i]));
  const working = busy !== null;

  function save() {
    const patch: Record<string, unknown> = {};
    if (fieldsDirty) Object.assign(patch, { title, description, tags: parsedTags });
    if (slidesDirty) {
      patch.slides = draft.map((d, i) => {
        const o = original[i];
        return {
          ...(d.heading !== o.heading ? { heading: d.heading } : {}),
          ...(d.body !== o.body ? { body: d.body } : {}),
          ...(d.bullets !== o.bullets ? { bullets: d.bullets.split("\n").map((b) => b.trim()).filter(Boolean) } : {}),
          ...(d.stat !== o.stat ? { stat: d.stat } : {}),
          ...(d.say !== o.say ? { say: d.say } : {}),
        };
      });
    }
    void onSave(row.id, patch);
  }

  const platforms: Array<{ name: string; kind: "youtube" | "rutube"; model: PlatformViewModel | null }> = [
    { name: "YouTube", kind: "youtube", model: vm.youtube },
    { name: "Rutube", kind: "rutube", model: vm.rutube },
  ];
  const confirmCopy = {
    publish: { icon: Rocket, variant: "warn" as const, key: "confirmPublish" },
    rebuild: { icon: RefreshCw, variant: "warn" as const, key: "confirmRebuild" },
    newScript: { icon: Sparkles, variant: "warn" as const, key: "confirmNewScript" },
    cancel: { icon: XCircle, variant: "warn" as const, key: "confirmCancel" },
    reupload: { icon: RefreshCw, variant: "warn" as const, key: "confirmReupload" },
  };
  const confirmAction = { publish: "publish", rebuild: "rebuild", newScript: "new-script", cancel: "cancel", reupload: "youtube-reupload" } as const;
  const active = confirm ? confirmCopy[confirm] : null;
  const publishTargets = vm.publishTargets.join(", ");

  return (
    <div className="mt-5 grid gap-5 overflow-hidden rounded-3xl border border-[#ececf4] bg-[#fafbff] p-4 md:grid-cols-[minmax(0,480px)_minmax(0,1fr)] md:p-5" data-video-id={row.id}>
      <div className="min-w-0 space-y-3">
        {row.hasVideo ? (
          <video
            controls
            preload="metadata"
            poster={row.hasCover ? `/api/root/weekly-video/${row.id}/file?kind=cover` : undefined}
            src={`/api/root/weekly-video/${row.id}/file?kind=video`}
            className="aspect-video w-full rounded-2xl bg-[#0b1024]"
          />
        ) : (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-2xl bg-[#eef1ff] px-4 text-center text-[13px] text-[#6f7282]">
            {vm.busy ? <RefreshCw className="size-5 animate-spin text-[#5566f6]" /> : null}
            {t(vm.busy ? "videoPreparing" : "videoMissing")}
          </div>
        )}
        {row.status === "rendering" || row.status === "render" ? (
          <div className="text-[12.5px] text-[#6f7282]">
            <div className="h-1.5 overflow-hidden rounded-full bg-[#e4e8ff]">
              <div className="h-full rounded-full bg-[#5566f6] transition-all" style={{ width: `${Math.min(100, Math.max(row.status === "rendering" ? 3 : 0, row.progress ?? 0))}%` }} />
            </div>
            <div className="mt-1">
              {row.status === "render" ? t("waitingAgent") : t("agentProgress", { progress: row.progress ?? 0, message: row.message ?? "" })}
            </div>
          </div>
        ) : null}
        {row.hasVideo ? (
          <p className="text-[12px] text-[#6f7282]">
            {[
              row.durationSec ? t("duration", { seconds: row.durationSec }) : null,
              row.fileSize ? t("size", { mb: (row.fileSize / 1_048_576).toFixed(1) }) : null,
              row.voiced ? t("voiced") : t("silent"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
        {row.hasVideo && !row.voiced ? <p className="rounded-2xl border border-[#f5d9a8] bg-[#fff8eb] px-3 py-2 text-[12.5px] text-[#8a5a00]">{t("silentHint")}</p> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[14px] font-semibold text-[#0b1024]">{t("week", { week: row.weekKey })}</span>
          <Pill tone={STATUS_TONE[row.status]}>{t(local(vm.statusKey))}</Pill>
          <span className="text-[12.5px] text-[#6f7282]">{t("topic", { topic: row.topicTitle })}</span>
        </div>
        {row.error ? <p className="text-[12.5px] text-[#a13a32]">{row.error}</p> : null}
        {row.status === "failed" ? <p className="text-[12.5px] text-[#6f7282]">{t("failedHint")}</p> : null}

        {row.script ? (
          <div className="space-y-2.5">
            <label className="block text-[12.5px] font-medium text-[#0b1024]">
              {t("fieldTitle")}
              <input className={cn(INPUT, "mt-1")} value={title} maxLength={100} disabled={!vm.canEdit || working} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block text-[12.5px] font-medium text-[#0b1024]">
              {t("fieldDescription")}
              <textarea className={cn(INPUT, "mt-1 min-h-28")} value={description} maxLength={5000} disabled={!vm.canEdit || working} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="block text-[12.5px] font-medium text-[#0b1024]">
              {t("fieldTags")}
              <input className={cn(INPUT, "mt-1")} value={tags} disabled={!vm.canEdit || working} onChange={(e) => setTags(e.target.value)} />
            </label>
            {slides.length > 0 ? (
              <details className="rounded-2xl bg-white p-3 ring-1 ring-[#ececf4]">
                <summary className="cursor-pointer text-[13px] font-medium text-[#3848c7]">{t("slides", { count: slides.length })}</summary>
                <p className="mt-2 text-[12px] text-[#6f7282]">{t("slidesHint")}</p>
                <div className="mt-2 space-y-3">
                  {draft.map((slide, i) => {
                    const set = (patch: Partial<SlideDraft>) => setDraft((all) => all.map((d, j) => (j === i ? { ...d, ...patch } : d)));
                    const disabled = !vm.canEdit || working;
                    return (
                      <fieldset key={i} className="space-y-1.5 rounded-xl border border-[#ececf4] p-3">
                        <legend className="px-1 text-[12px] font-semibold text-[#6f7282]">{t("slide", { n: i + 1, kind: slides[i].kind })}</legend>
                        <label className="block text-[12px] text-[#6f7282]">
                          {t("slideHeading")}
                          <input className={cn(INPUT, "mt-0.5")} value={slide.heading} maxLength={70} disabled={disabled} onChange={(e) => set({ heading: e.target.value })} />
                        </label>
                        <label className="block text-[12px] text-[#6f7282]">
                          {t("slideBody")}
                          <textarea className={cn(INPUT, "mt-0.5 min-h-16")} value={slide.body} maxLength={220} disabled={disabled} onChange={(e) => set({ body: e.target.value })} />
                        </label>
                        <label className="block text-[12px] text-[#6f7282]">
                          {t("slideBullets")}
                          <textarea className={cn(INPUT, "mt-0.5 min-h-16")} value={slide.bullets} disabled={disabled} onChange={(e) => set({ bullets: e.target.value })} />
                        </label>
                        <label className="block text-[12px] text-[#6f7282]">
                          {t("slideStat")}
                          <input className={cn(INPUT, "mt-0.5")} value={slide.stat} maxLength={12} disabled={disabled} onChange={(e) => set({ stat: e.target.value })} />
                        </label>
                        <label className="block text-[12px] text-[#6f7282]">
                          {t("slideSay")}
                          <textarea className={cn(INPUT, "mt-0.5 min-h-20")} value={slide.say} maxLength={400} disabled={disabled} onChange={(e) => set({ say: e.target.value })} />
                        </label>
                      </fieldset>
                    );
                  })}
                </div>
              </details>
            ) : null}
            {vm.canEdit && (fieldsDirty || slidesDirty) ? (
              <button type="button" className={BTN_PRIMARY} disabled={working} onClick={save}>
                {busy === `${row.id}:save` ? <RefreshCw className="size-4 animate-spin" /> : <Save className="size-4" />}
                {t("save")}
              </button>
            ) : null}
          </div>
        ) : null}

        {platforms.some((p) => p.model) ? (
          <ul className="space-y-2">
            {platforms.map(({ name, kind, model }) =>
              model ? (
                <li key={kind} className="rounded-2xl bg-white p-3 text-[13px] ring-1 ring-[#ececf4]" data-platform={kind}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0b1024]">{name}</span>
                    <Pill tone={PLATFORM_TONE[local(model.labelKey).replace("platform.", "")]}>{t(local(model.labelKey))}</Pill>
                    {model.href ? (
                      <a href={model.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#3848c7] hover:underline">
                        {t(model.state.status === "forced-private" ? "openStudio" : "openLink")} <ExternalLink className="size-3" />
                      </a>
                    ) : null}
                    {model.action ? (
                      <button type="button" className={cn(BTN_SMALL, "ml-auto")} disabled={working} onClick={() => void onAction(row.id, model.action!, "platformQueued")}>
                        {busy === `${row.id}:${model.action}` ? <RefreshCw className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                        {t(model.action === "resume-youtube" ? "resume" : "retry")}
                      </button>
                    ) : null}
                    {model.reuploadAction ? (
                      <button type="button" className={cn(BTN_SMALL, model.action ? "" : "ml-auto")} disabled={working} onClick={() => setConfirm("reupload")}>
                        <RefreshCw className="size-3.5" />
                        {t("reupload")}
                      </button>
                    ) : null}
                  </div>
                  {model.hintKey ? <p className="mt-1.5 text-[12.5px] text-[#8a5a00]">{t(local(model.hintKey))}</p> : null}
                  {model.error ? <p className="mt-1.5 text-[12.5px] text-[#a13a32]">{model.error}</p> : null}
                </li>
              ) : null,
            )}
          </ul>
        ) : null}

        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
          {vm.canPublish ? (
            <button type="button" className={BTN_PRIMARY} disabled={working || fieldsDirty || slidesDirty || vm.publishBlocked || vm.publishNeedsRebuild} onClick={() => setConfirm("publish")} title={vm.publishNeedsRebuild ? t("rebuildFirst") : vm.publishBlocked ? t("noPlatforms") : fieldsDirty || slidesDirty ? t("saveFirst") : undefined}>
              <Rocket className="size-4" /> {t("publish")}
            </button>
          ) : null}
          {vm.publishNeedsRebuild ? (
            <p className="basis-full text-[12.5px] text-[#a13a32]">{t("rebuildFirst")}</p>
          ) : null}
          {vm.canPublish && vm.publishBlocked ? (
            <p className="basis-full text-[12.5px] text-[#a13a32]">{t("noPlatforms")}</p>
          ) : null}
          {vm.canRebuild ? (
            <button type="button" className={BTN_SMALL} disabled={working} onClick={() => setConfirm("rebuild")}>
              <RefreshCw className="size-3.5" /> {t("rebuild")}
            </button>
          ) : null}
          {vm.canNewScript ? (
            <button type="button" className={BTN_SMALL} disabled={working} onClick={() => setConfirm("newScript")}>
              <Sparkles className="size-3.5" /> {t("newScript")}
            </button>
          ) : null}
          {vm.canCancel ? (
            <button type="button" className={cn(BTN_SMALL, BTN_DANGER)} disabled={working} onClick={() => setConfirm("cancel")}>
              <XCircle className="size-3.5" /> {t("cancel")}
            </button>
          ) : null}
        </div>
      </div>

      {active && confirm ? (
        <ConfirmDialog
          open
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            const kind = confirm;
            setConfirm(null);
            await onAction(row.id, confirmAction[kind], kind === "publish" ? "publishStarted" : undefined);
          }}
          icon={active.icon}
          variant={active.variant}
          title={t(`${active.key}Title`)}
          description={t(`${active.key}Description`, { week: row.weekKey, targets: publishTargets })}
          bullets={[
            { label: t(`${active.key}Bullet1`, { targets: publishTargets }) },
            { label: t(`${active.key}Bullet2`, { targets: publishTargets }), tone: "info" },
          ]}
          cancelLabel={t("keep")}
          confirmLabel={t(`${active.key}Confirm`)}
        />
      ) : null}
    </div>
  );
}

// ─────────────────────────────── подключения ───────────────────────────────

function Connections({
  view,
  busy,
  t,
  when,
  run,
  refresh,
}: {
  view: PageView;
  busy: string | null;
  t: Translate;
  when: (iso: string) => string;
  run: <T>(name: string, task: () => Promise<T>, onDone?: (data: T) => void) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const { youtube, rutube, agentSeenAt } = view;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState(false);

  const saveClient = () =>
    run(
      "client",
      () => callJson<unknown>("/api/root/weekly-video/youtube", "POST", { clientId, clientSecret }),
      () => {
        setClientSecret("");
        toast.success(t("clientSaved"));
        void refresh();
      },
    );

  const disconnect = () =>
    run(
      "disconnect",
      () => callJson<unknown>("/api/root/weekly-video/youtube", "DELETE"),
      () => {
        toast.success(t("disconnected"));
        void refresh();
      },
    );

  const downloadConfig = () =>
    run(
      "agent-config",
      async () => {
        const response = await fetch("/api/root/weekly-video/agent-config", { method: "POST" });
        if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || "Error");
        return response.blob();
      },
      (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "agent.json";
        link.click();
        URL.revokeObjectURL(url);
        toast.success(t("configIssued"));
      },
    );

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(RUTUBE_LOGIN_COMMAND);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  const rutubeState = rutube.loggedIn === null ? "unknown" : rutube.loggedIn ? "loggedIn" : "needsLogin";

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-3" data-video-connections>
      <div className="rounded-2xl border border-[#ececf4] p-4">
        <h3 className="text-[14px] font-semibold text-[#0b1024]">YouTube</h3>
        <p className="mt-1 text-[12.5px] text-[#6f7282]">
          {youtube.connected ? t("youtubeConnected", { channel: youtube.channelTitle ?? youtube.channelId ?? "—" }) : t(youtube.configured ? "youtubeNotConnected" : "youtubeNotConfigured")}
        </p>
        <div className="mt-3 space-y-2">
          <input className={INPUT} placeholder="Client ID" aria-label="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
          <input
            className={INPUT}
            type="password"
            placeholder={t("clientSecretPlaceholder")}
            aria-label="Client Secret"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            autoComplete="new-password"
          />
          <p className="text-[12px] text-[#6f7282]">
            {t("redirectUri")}: <code className="break-all font-mono">{youtube.redirectUri}</code>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={BTN_SMALL} disabled={busy !== null || clientId.trim().length < 10} onClick={saveClient}>
              <Save className="size-3.5" /> {t("saveClient")}
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- начало OAuth: API-маршрут отвечает редиректом на Google */}
            <a
              href="/api/root/weekly-video/youtube"
              aria-disabled={!youtube.configured}
              className={cn(BTN_PRIMARY, !youtube.configured && "pointer-events-none opacity-50")}
            >
              <Link2 className="size-3.5" /> {t(youtube.connected ? "reconnect" : "connect")}
            </a>
            {youtube.connected ? (
              <button type="button" className={cn(BTN_SMALL, BTN_DANGER)} disabled={busy !== null} onClick={() => setConfirmDisconnect(true)}>
                <Unplug className="size-3.5" /> {t("disconnect")}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#ececf4] p-4">
        <h3 className="text-[14px] font-semibold text-[#0b1024]">Rutube</h3>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-[#6f7282]">
          <Pill tone={rutubeState === "loggedIn" ? PLATFORM_TONE.published : rutubeState === "needsLogin" ? PLATFORM_TONE.needsLogin : undefined}>{t(`rutube.${rutubeState}`)}</Pill>
          {rutube.checkedAt ? <span>{t("checkedAt", { when: when(rutube.checkedAt) })}</span> : null}
        </p>
        <p className="mt-3 text-[12.5px] text-[#6f7282]">{t("rutubeLoginHint")}</p>
        <div className="mt-2 flex items-center gap-2 rounded-xl bg-[#0b1024] px-3 py-2">
          <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-[#a3f7d7]">{RUTUBE_LOGIN_COMMAND}</code>
          <button type="button" onClick={copyCommand} aria-label={t("copy")} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-[#ececf4] p-4">
        <h3 className="text-[14px] font-semibold text-[#0b1024]">{t("agentTitle")}</h3>
        <p className="mt-1 text-[12.5px] text-[#6f7282]">{agentSeenAt ? t("agentSeen", { when: when(agentSeenAt) }) : t("agentNever")}</p>
        <p className="mt-3 text-[12.5px] text-[#6f7282]">{t("agentHint")}</p>
        <code className="mt-2 block break-all rounded-xl bg-[#f4f4f8] px-3 py-2 font-mono text-[11.5px] text-[#0b1024]">
          {t("installCommand")}
        </code>
        <button type="button" className={cn(BTN_SMALL, "mt-3")} disabled={busy !== null} onClick={() => setConfirmConfig(true)}>
          {busy === "agent-config" ? <RefreshCw className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          {t("downloadConfig")}
        </button>
        <p className="mt-2 text-[12px] text-[#6f7282]">{t("tokenWarning")}</p>
      </div>

      <ConfirmDialog
        open={confirmConfig}
        onClose={() => setConfirmConfig(false)}
        onConfirm={async () => {
          setConfirmConfig(false);
          await downloadConfig();
        }}
        icon={Download}
        variant="warn"
        title={t("confirmConfigTitle")}
        description={t("confirmConfigDescription")}
        bullets={[{ label: t("confirmConfigBullet1") }, { label: t("confirmConfigBullet2"), tone: "info" }]}
        cancelLabel={t("keep")}
        confirmLabel={t("downloadConfig")}
      />
      <ConfirmDialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        onConfirm={async () => {
          setConfirmDisconnect(false);
          await disconnect();
        }}
        icon={Unplug}
        variant="warn"
        title={t("confirmDisconnectTitle")}
        description={t("confirmDisconnectDescription")}
        bullets={[{ label: t("confirmDisconnectBullet1") }, { label: t("confirmDisconnectBullet2"), tone: "info" }]}
        cancelLabel={t("keep")}
        confirmLabel={t("disconnect")}
      />
    </div>
  );
}
