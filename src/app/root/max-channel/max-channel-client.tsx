"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { OperationsPanel } from "./operations-panel";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Bold,
  CalendarClock,
  Check,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Italic,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  CHANNEL_PLATFORM_LABELS,
  MAX_POST_IMAGES_LIMIT,
  MAX_POST_STATUS_LABELS,
  MAX_POST_TEMPLATES,
  MAX_POST_TEXT_LIMIT,
  defaultCampaign,
  type ChannelPlatform,
  type MaxPostStatus,
} from "@/lib/max/channel-post";
import { planTelegramPost } from "@/lib/max/telegram-post";
import { rubricOf } from "@/lib/smm/quality";
import { WESETUP_BRAND } from "@/lib/smm/brand-profile";
import { cn } from "@/lib/utils";

import { CsvImport, PhotoRegenerator, PostExtraActions, RubricPicker, SendOptionsBox, TemplateBuilder, WeekPlan, type SendOptions } from "./smm-extras";
import { MediaPicker } from "./media-picker";
import { SmmQualityPanel } from "./smm-quality-panel";
import { CampaignPanel } from "./campaign-panel";
import { QuickPlanPanel } from "./quick-plan-panel";

export type ChannelView = {
  id: string;
  platform: ChannelPlatform;
  chatId: string;
  title: string;
  link: string | null;
  botIsAdmin: boolean;
  removed: boolean;
  announceBlog: boolean;
};

export type PostView = {
  groupingId?: string | null;
  id: string;
  channelId: string;
  text: string;
  images: string[];
  media?: {path:string;kind:"image"|"video"|"audio"}[];
  poll?: {question:string;options:string[];quiz:boolean;correctOption?:number;anonymous:boolean;multiple:boolean}|null;
  buttonText: string | null;
  buttonUrl: string | null;
  campaign: string | null;
  status: MaxPostStatus;
  scheduledAt: string | null;
  sentAt: string | null;
  url: string | null;
  error: string | null;
  source: string;
  createdAt: string;
  rubric: string | null;
  clicks: number;
  qualityScore: number | null;
  qualityVerdict: string | null;
  approval: string;
  silent: boolean;
  pin: boolean;
  disablePreview: boolean;
  protect: boolean;
  deleteAt: string | null;
};

type BotState = { info: { name: string; username: string } | null; tokenConfigured: boolean; separate: boolean };

type Props = {
  bots: Record<ChannelPlatform, BotState>;
  channels: ChannelView[];
  posts: PostView[];
  articles: Array<{ slug: string; title: string; excerpt: string }>;
  /** Блок «Автопосты» — рисует страница (autoposts-panel.tsx). */
  autoposts?: ReactNode;
  /** Вкладка «Видео» — рисует страница (video-panel.tsx). */
  video?: ReactNode;
};

type Draft = {
  editingId: string | null;
  editingStatus: MaxPostStatus | null;
  /** Куда публиковать; при правке — один канал поста. */
  channelIds: string[];
  text: string;
  images: string[];
  media?: {path:string;kind:"image"|"video"|"audio"}[];
  poll?: {question:string;options:string[];quiz:boolean;correctOption?:number;anonymous:boolean;multiple:boolean}|null;
  buttonText: string;
  buttonUrl: string;
  campaign: string;
  scheduledAt: string;
  rubric: string;
} & SendOptions;

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6";
const SECTION_LABEL = "mb-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]";
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
const BTN_PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:cursor-not-allowed disabled:opacity-50";
const BTN_OUTLINE =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:cursor-not-allowed disabled:opacity-50";
const BTN_SMALL =
  "inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:opacity-50";

const STATUS_TONE: Record<MaxPostStatus, string> = {
  draft: "bg-[#f5f6ff] text-[#3848c7]",
  review: "bg-[#fff8e6] text-[#9a6200]",
  scheduled: "bg-[#eef1ff] text-[#3848c7]",
  sending: "bg-[#eef1ff] text-[#3848c7]",
  sent: "bg-[#ecfdf5] text-[#116b2a]",
  failed: "bg-[#fff4f2] text-[#a13a32]",
  deleted: "bg-[#f4f4f8] text-[#6f7282]",
};

function emptyDraft(channelIds: string[]): Draft {
  return {
    editingId: null,
    editingStatus: null,
    channelIds,
    text: "",
    images: [],
    buttonText: "",
    buttonUrl: "",
    campaign: defaultCampaign(),
    scheduledAt: "",
    rubric: "",
    silent: false,
    pin: false,
    disablePreview: false,
    protect: false,
    deleteAt: "",
    needsApproval: false,
  };
}

/** A09: несохранённый новый пост живёт в браузере, пока его не отправят. */
const AUTOSAVE_KEY = "wesetup:channel-draft";

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  return new Date(new Date(iso).getTime()+10_800_000).toISOString().slice(0,16);
}

function formatWhen(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ru-RU", { timeZone:"Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/** Быстрый выбор времени: ближайшие удобные слоты для постов. */
function quickTimes(now: Date): Array<{ label: string; value: string }> {
  const moscowNow=new Date(now.getTime()+10_800_000);
  const at = (days: number, hour: number) => {
    const date = new Date(moscowNow);
    date.setUTCDate(date.getUTCDate() + days);
    date.setUTCHours(hour, 0, 0, 0);
    return new Date(date.getTime()-10_800_000);
  };
  const slots: Array<{ label: string; date: Date }> = [];
  if (moscowNow.getUTCHours() < 17) slots.push({ label: "Сегодня в 18:00", date: at(0, 18) });
  slots.push({ label: "Завтра в 10:00", date: at(1, 10) });
  slots.push({ label: "Завтра в 18:00", date: at(1, 18) });
  const toMonday = (8 - moscowNow.getUTCDay()) % 7 || 7;
  if (toMonday > 1) slots.push({ label: "В понедельник в 10:00", date: at(toMonday, 10) });
  return slots.map((slot) => ({ label: slot.label, value: toLocalInput(slot.date.toISOString()) }));
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (date.toDateString() === today.toDateString()) return "Сегодня";
  if (date.toDateString() === tomorrow.toDateString()) return "Завтра";
  return date.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
}

function PlatformBadge({ platform }: { platform: ChannelPlatform }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        platform === "telegram" ? "bg-[#e8f4fd] text-[#1d6fa5]" : "bg-[#eef1ff] text-[#3848c7]",
      )}
    >
      {CHANNEL_PLATFORM_LABELS[platform]}
    </span>
  );
}

async function callJson(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw Object.assign(new Error(typeof data.error === "string" ? data.error : "Не получилось — повторите позже."), {
      status: response.status,
      data,
    });
  }
  return data;
}

export function MaxChannelClient({ bots, channels, posts, articles, autoposts, video }: Props) {
  const router = useRouter();
  const t = useTranslations("smmWorkspace");
  const tabIds = ["plan", "generate", "posts", "autoposts", "video", "campaigns", "media", "reports", "connections"] as const;
  type Tab = typeof tabIds[number];
  const [tab, setTab] = useState<Tab>("plan");
  // Редактор поста — всплывающее окно поверх любой вкладки (как в Yesbeat).
  const [editorOpen, setEditorOpen] = useState(false);
  function selectTab(value: string) {
    if (!tabIds.includes(value as Tab)) return;
    setTab(value as Tab);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${value}`);
  }
  useEffect(() => {
    const restore = () => {
      // Вкладка — из #якоря, а после OAuth YouTube — из ?tab=video.
      const value = window.location.hash.slice(1) || new URLSearchParams(window.location.search).get("tab") || "";
      // Старые ссылки на вкладку «Создать пост» открывают окно редактора.
      if (value === "composer") setEditorOpen(true);
      setTab(tabIds.includes(value as Tab) ? value as Tab : "plan");
    };
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  function openComposer() {
    setEditorOpen(true);
  }
  const usable = channels.filter((channel) => !channel.removed);
  const defaultChannelIds = usable.filter((channel) => channel.botIsAdmin).map((channel) => channel.id);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(defaultChannelIds));
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<
    null | { kind: "publish" } | { kind: "delete"; post: PostView } | { kind: "gate"; message: string; retry: () => Promise<void> }
  >(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AUTOSAVE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Draft>;
        if (parsed.text?.trim()) {
          setDraft((current) => ({ ...current, ...parsed, editingId: null, editingStatus: null }));
          toast.message("Восстановлен несохранённый черновик");
        }
      }
    } catch {
      /* битый черновик — игнорируем */
    }
  }, []);
  useEffect(() => {
    if (draft.editingId) return;
    const timer = setTimeout(() => {
      try {
        if (draft.text.trim()) window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(draft));
        else window.localStorage.removeItem(AUTOSAVE_KEY);
      } catch {
        /* приватный режим */
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [draft]);

  const selected = usable.filter((item) => draft.channelIds.includes(item.id));
  const selectedNames = selected.map((item) => `«${item.title}» (${CHANNEL_PLATFORM_LABELS[item.platform]})`).join(" и ");
  const editingSent = draft.editingStatus === "sent";
  const telegramSelected = selected.some((item) => item.platform === "telegram");
  const telegramSplit = telegramSelected && draft.images.length > 0 && planTelegramPost(draft).mode === "photos-then-text";
  const scheduled = posts
    .filter((post) => post.status === "scheduled" && post.scheduledAt)
    .sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));

  function toggleChannel(id: string) {
    setDraft((current) => ({
      ...current,
      channelIds: current.channelIds.includes(id) ? current.channelIds.filter((item) => item !== id) : [...current.channelIds, id],
    }));
  }

  function patch(next: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...next }));
  }

  function applyTemplate(template: { text: string; buttonText: string; buttonUrl: string; campaign: string }) {
    patch({ text: template.text, buttonText: template.buttonText, buttonUrl: template.buttonUrl, campaign: template.campaign });
    textRef.current?.focus();
  }

  function wrapSelection(before: string, after = before, placeholder = "текст") {
    const area = textRef.current;
    if (!area) return;
    const { selectionStart: start, selectionEnd: end, value } = area;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    patch({ text: next });
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  }

  async function uploadImages(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_POST_IMAGES_LIMIT - draft.images.length;
    if (room <= 0) {
      toast.error(`Не больше ${MAX_POST_IMAGES_LIMIT} картинок в посте`);
      return;
    }
    setBusy("upload");
    try {
      const added: string[] = [];
      for (const file of Array.from(files).slice(0, room)) {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/root/max-channel/images", { method: "POST", body: form });
        const data = (await response.json().catch(() => ({}))) as { path?: string; error?: string };
        if (!response.ok || !data.path) throw new Error(data.error ?? "Картинка не загрузилась");
        added.push(data.path);
      }
      setDraft((current) => ({ ...current, images: [...current.images, ...added] }));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function payload(action?: "draft" | "schedule" | "publish") {
    return {
      ...(action ? { action } : {}),
      channelIds: draft.channelIds,
      text: draft.text,
      images: draft.images,
      media: draft.media ?? [], poll: draft.poll ?? null,
      buttonText: draft.buttonText || null,
      buttonUrl: draft.buttonUrl || null,
      campaign: draft.campaign || null,
      scheduledAt: action === "schedule" && draft.scheduledAt ? new Date(`${draft.scheduledAt}:00+03:00`).toISOString() : null,
      rubric: draft.rubric || null,
      silent: draft.silent,
      pin: draft.pin,
      disablePreview: draft.disablePreview,
      protect: draft.protect,
      deleteAt: draft.deleteAt ? new Date(`${draft.deleteAt}:00+03:00`).toISOString() : null,
      needsApproval: draft.needsApproval,
    };
  }

  async function submit(action: "draft" | "schedule" | "publish", force = false) {
    if (action === "schedule" && !draft.scheduledAt) {
      toast.error("Выберите дату и время публикации");
      return;
    }
    setBusy(action);
    try {
      if (draft.editingId) {
        await callJson(`/api/root/max-channel/posts/${draft.editingId}`, "PATCH", {
          ...payload(),
          force,
          scheduledAt: action === "schedule" ? new Date(`${draft.scheduledAt}:00+03:00`).toISOString() : null,
        });
        if (action === "publish" && !editingSent && !draft.needsApproval) {
          await callJson(`/api/root/max-channel/posts/${draft.editingId}/publish`, "POST", { force });
        }
      } else {
        const result = await callJson("/api/root/max-channel/posts", "POST", { ...payload(action), force });
        const failed = Array.isArray(result.failed) ? (result.failed as string[]) : [];
        if (failed.length) toast.error(`Не везде получилось. ${failed.join(" ")}`);
      }
      const where = selected.length > 1 ? "в каналах" : "в канале";
      toast.success(
        draft.needsApproval && action !== "draft"
          ? "Пост отправлен на согласование"
          : editingSent
            ? "Пост изменён в канале"
            : action === "publish"
              ? `Пост опубликован ${where}`
              : action === "schedule"
                ? `Пост выйдет ${formatWhen(new Date(`${draft.scheduledAt}:00+03:00`).toISOString())} ${where}`
                : "Черновик сохранён",
      );
      setDraft(emptyDraft(defaultChannelIds));
      setEditorOpen(false);
      try {
        window.localStorage.removeItem(AUTOSAVE_KEY);
      } catch {
        /* приватный режим */
      }
      router.refresh();
    } catch (error) {
      const failure = error as Error & { status?: number; data?: { gate?: boolean } };
      if (failure.status === 422 && failure.data?.gate && !force) {
        // B02: проверка качества против — решает человек.
        setConfirm({ kind: "gate", message: failure.message, retry: () => submit(action, true) });
      } else {
        toast.error(failure.message);
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  function startEdit(post: PostView) {
    setDraft({
      editingId: post.id,
      editingStatus: post.status,
      channelIds: [post.channelId],
      text: post.text,
      images: post.images,
      media: post.media ?? [], poll: post.poll ?? null,
      buttonText: post.buttonText ?? "",
      buttonUrl: post.buttonUrl ?? "",
      campaign: post.campaign ?? "",
      scheduledAt: post.status === "scheduled" || post.status === "review" ? toLocalInput(post.scheduledAt) : "",
      rubric: post.rubric ?? "",
      silent: post.silent,
      pin: post.pin,
      disablePreview: post.disablePreview,
      protect: post.protect,
      deleteAt: toLocalInput(post.deleteAt),
      needsApproval: false,
    });
    openComposer();
  }

  async function publishExisting(post: PostView, force = false) {
    setBusy(`publish-${post.id}`);
    try {
      await callJson(`/api/root/max-channel/posts/${post.id}/publish`, "POST", { force });
      toast.success("Пост опубликован в канале");
    } catch (error) {
      const failure = error as Error & { status?: number; data?: { gate?: boolean } };
      if (failure.status === 422 && failure.data?.gate && !force) {
        setConfirm({ kind: "gate", message: failure.message, retry: () => publishExisting(post, true) });
      } else toast.error(failure.message);
    } finally {
      setBusy(null);
      router.refresh();
    }
  }

  async function removePost(post: PostView) {
    setBusy(`delete-${post.id}`);
    try {
      const data = await callJson(`/api/root/max-channel/posts/${post.id}`, "DELETE");
      toast.success(data.removedFromChannel ? "Пост удалён из канала" : "Пост удалён");
      if (draft.editingId === post.id) {
        setDraft(emptyDraft(defaultChannelIds));
        setEditorOpen(false);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
      router.refresh();
    }
  }

  async function discover() {
    setBusy("discover");
    try {
      const data = await callJson("/api/root/max-channel/channels", "POST", { action: "discover" });
      const found = Number(data.found ?? 0);
      toast.success(found ? `Найдено событий о каналах: ${found}` : "Список каналов обновлён");
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function connectTelegram(ref: string) {
    setBusy("connect-telegram");
    try {
      const data = await callJson("/api/root/max-channel/channels", "POST", { platform: "telegram", chatId: ref });
      if (data.botIsAdmin) toast.success(`Канал «${String(data.title)}» подключён — можно публиковать`);
      else toast.error(`Канал «${String(data.title)}» найден, но бот в нём не администратор`);
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function toggleAnnounce(item: ChannelView) {
    setBusy(`announce-${item.id}`);
    try {
      await callJson(`/api/root/max-channel/channels/${item.id}`, "PATCH", { announceBlog: !item.announceBlog });
      toast.success(item.announceBlog ? "Автоанонс статей выключен" : "Новые статьи блога будут выходить в канале");
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const textLength = draft.text.length;
  const canSubmit = selected.length > 0 && draft.text.trim().length > 0 && textLength <= MAX_POST_TEXT_LIMIT && !busy;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("title")}</h1>
          <p className="mt-1 text-[14px] text-[#6f7282]">
            {t("description")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (draft.editingId) setDraft(emptyDraft(defaultChannelIds));
            openComposer();
          }}
          className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/25"
        >
          <Pencil className="size-4" /> {t("composer")}
        </button>
      </div>

      <Tabs value={tab} onValueChange={selectTab} className="min-w-0 gap-6">
        <div className="max-w-full overflow-x-auto pb-1">
          <TabsList aria-label={t("navigation")} className="h-auto min-h-14 min-w-max gap-1 rounded-2xl bg-[var(--app-veil)] p-1">
            {tabIds.map(id => <TabsTrigger key={id} value={id} className="h-11 min-h-11 flex-none rounded-xl px-4 text-[14px] data-[state=active]:bg-[#5566f6] data-[state=active]:text-white dark:data-[state=active]:!bg-[#5566f6] dark:data-[state=active]:!text-white">{t(id)}</TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="plan" forceMount className="space-y-6 data-[state=inactive]:hidden">
      <section className={CARD}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className={cn(SECTION_LABEL, "mb-0")}>План недели</div>
          <div className="flex items-center gap-3">
            <span className="text-[12px] text-[#9b9fb3]">Выходят сами, проверка — раз в минуту</span>
            <CsvImport channelIds={defaultChannelIds} />
          </div>
        </div>
        <p className="mb-3 text-[12px] text-[#9b9fb3]">
          CSV: дата;время;текст;кнопка;ссылка;рубрика (ДД.ММ.ГГГГ и ЧЧ:ММ по Москве). Посты с блокирующими замечаниями встают черновиками.
        </p>
        <div className="mb-5">
          <WeekPlan
            posts={posts}
            onEdit={(id) => {
              const post = posts.find((item) => item.id === id);
              if (post && post.status !== "deleted" && post.status !== "sending") startEdit(post);
            }}
            onSlot={(iso) => {
              patch({ scheduledAt: toLocalInput(iso) });
              openComposer();
              toast.message(`Время поставлено: ${formatWhen(iso)} — нажмите «Запланировать»`);
            }}
          />
        </div>
        {scheduled.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-4 py-5 text-center text-[13px] text-[#6f7282]">
            {t("emptyPlan")}
          </p>
        ) : (
          <ol className="space-y-4">
            {Array.from(new Set(scheduled.map((post) => dayLabel(post.scheduledAt!)))).map((day) => (
              <li key={day}>
                <div className="mb-1.5 text-[13px] font-semibold text-[#0b1024] first-letter:uppercase">{day}</div>
                <ul className="space-y-1.5">
                  {scheduled
                    .filter((post) => dayLabel(post.scheduledAt!) === day)
                    .map((post) => {
                      const channelItem = channels.find((item) => item.id === post.channelId);
                      return (
                        <li key={post.id}>
                          <button
                            type="button"
                            onClick={() => startEdit(post)}
                            className="flex w-full items-center gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-3 py-2.5 text-left transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                          >
                            <span className="w-12 shrink-0 text-[14px] font-semibold tabular-nums text-[#3848c7]">
                              {new Date(post.scheduledAt!).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                            </span>
                            {channelItem ? <PlatformBadge platform={channelItem.platform} /> : null}
                            <span className="min-w-0 flex-1 truncate text-[14px] text-[#0b1024]">{firstLineOf(post.text)}</span>
                            <Pencil className="size-4 shrink-0 text-[#9b9fb3]" />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </section>

        </TabsContent>
        <TabsContent value="generate" forceMount className="space-y-6 data-[state=inactive]:hidden">
          <QuickPlanPanel channels={channels} onEdit={startEdit} visible={tab === "generate"} />
        </TabsContent>
        <TabsContent value="posts" forceMount className="space-y-6 data-[state=inactive]:hidden">
<CampaignPanel section="calendar" visible={tab === "posts"} channels={channels} text={draft.text} onText={(text) => patch({ text })} onEdit={startEdit} onImage={path=>patch({images:[path],media:[]})} />
      <section className={CARD}>
        <div className={SECTION_LABEL}>Все посты</div>
        {posts.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-12 text-center">
            <div className="text-[15px] font-medium text-[#0b1024]">Постов пока нет</div>
            <p className="mx-auto mt-1.5 max-w-[380px] text-[13px] text-[#6f7282]">
              {t("emptyPosts")}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#ececf4]">
            {posts.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                channel={channels.find((item) => item.id === post.channelId) ?? null}
                busy={busy}
                onEdit={() => startEdit(post)}
                onPublish={() => void publishExisting(post)}
                onDelete={() => setConfirm({ kind: "delete", post })}
              />
            ))}
          </ul>
        )}
      </section>


        </TabsContent>
        <TabsContent value="campaigns" forceMount className="space-y-6 data-[state=inactive]:hidden">
<CampaignPanel section="campaigns" visible={tab === "campaigns"} channels={channels} text={draft.text} onText={(text) => patch({ text })} onEdit={startEdit} onImage={path=>patch({images:[path],media:[]})} />
        </TabsContent>
        <TabsContent value="autoposts" forceMount className="space-y-6 data-[state=inactive]:hidden">
      {autoposts}
        </TabsContent>
        <TabsContent value="video" forceMount className="space-y-6 data-[state=inactive]:hidden">
      {video}
        </TabsContent>
        <TabsContent value="media" forceMount className="space-y-6 data-[state=inactive]:hidden">
<MediaPicker onSelect={item=>{const external=draft.channelIds.length>0&&channels.filter(c=>draft.channelIds.includes(c.id)).every(c=>c.platform==="vk"||c.platform==="instagram");patch({media:external?[...(draft.media??[]),{path:item.path,kind:item.kind}].slice(0,10):[{path:item.path,kind:item.kind}],images:external?draft.images:[]});openComposer();}} expanded/>
        </TabsContent>
        <TabsContent value="reports" forceMount className="space-y-6 data-[state=inactive]:hidden">
<OperationsPanel section="reports" />
        </TabsContent>
        <TabsContent value="connections" forceMount className="space-y-6 data-[state=inactive]:hidden">
      <ConnectionCard
        bots={bots}
        channels={channels}
        busy={busy}
        onDiscover={discover}
        onConnectTelegram={connectTelegram}
        onToggleAnnounce={toggleAnnounce}
      />

<OperationsPanel section="connections" />
        </TabsContent>
      </Tabs>

      <Dialog
        open={editorOpen}
        onOpenChange={(open) => {
          setEditorOpen(open);
          // Закрыли окно правки — правка отменяется; новый пост остаётся в автосохранении.
          if (!open && draft.editingId) setDraft(emptyDraft(defaultChannelIds));
          if (!open && window.location.hash === "#composer") selectTab(tab);
        }}
      >
        <DialogContent
          className="w-[calc(100vw-2rem)] gap-6 p-4 sm:max-w-[1240px] md:p-6"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            textRef.current?.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="pr-10 text-[20px] font-semibold text-[#0b1024]">
            {draft.editingId ? (editingSent ? "Правка опубликованного поста" : "Правка поста") : "Новый пост"}
          </DialogTitle>
      <div ref={composerRef} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section className={CARD}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className={cn(SECTION_LABEL, "mb-0")}>Текст и оформление</div>
            {draft.editingId ? (
              <button type="button" className={BTN_SMALL} onClick={() => { setDraft(emptyDraft(defaultChannelIds)); setEditorOpen(false); }}>
                <X className="size-4" /> Отменить правку
              </button>
            ) : null}
          </div>

          {!draft.editingId ? (
            <div className="mb-5">
              <div className="mb-2 flex items-center gap-1.5 text-[13px] text-[#6f7282]">
                <Sparkles className="size-4 text-[#5566f6]" /> Начать с шаблона — текст можно править
              </div>
              <div className="flex flex-wrap gap-2">
                {MAX_POST_TEMPLATES.map((template) => (
                  <button
                    key={template.key}
                    type="button"
                    onClick={() => applyTemplate(template)}
                    className="rounded-full bg-[#f5f6ff] px-3 py-1.5 text-[13px] text-[#3848c7] transition-colors duration-150 hover:bg-[#eef1ff]"
                  >
                    {template.title}
                  </button>
                ))}
                {articles.length ? (
                  <select
                    aria-label="Анонс статьи блога"
                    value=""
                    onChange={(event) => {
                      const article = articles.find((item) => item.slug === event.target.value);
                      if (!article) return;
                      applyTemplate({
                        text: `**${article.title}**\n\n${article.excerpt}`,
                        buttonText: "Читать статью",
                        buttonUrl: `https://wesetup.ru/blog/${article.slug}`,
                        campaign: `blog-${article.slug}`.slice(0, 60),
                      });
                    }}
                    className="h-[34px] rounded-full border-0 bg-[#f5f6ff] px-3 text-[13px] text-[#3848c7] transition-colors duration-150 hover:bg-[#eef1ff] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
                  >
                    <option value="">Анонс статьи блога…</option>
                    {articles.map((article) => (
                      <option key={article.slug} value={article.slug}>
                        {article.title}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            </div>
          ) : null}

          {usable.length ? (
            <div className="mb-4">
              <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Куда публиковать</span>
              <div className="flex flex-wrap gap-2">
                {(draft.editingId ? selected : usable).map((item) => {
                  const on = draft.channelIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={on}
                      disabled={Boolean(draft.editingId)}
                      onClick={() => toggleChannel(item.id)}
                      className={cn(
                        "inline-flex h-10 items-center gap-2 rounded-2xl border px-3 text-[14px] transition-colors duration-150 disabled:cursor-default",
                        on
                          ? "border-[#5566f6] bg-[#f5f6ff] text-[#0b1024]"
                          : "border-[#dcdfed] bg-white text-[#6f7282] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-4 items-center justify-center rounded-md border",
                          on ? "border-[#5566f6] bg-[#5566f6] text-white" : "border-[#dcdfed] bg-white",
                        )}
                      >
                        {on ? <Check className="size-3" /> : null}
                      </span>
                      <PlatformBadge platform={item.platform} />
                      <span className="max-w-[180px] truncate">{item.title}</span>
                      {!item.botIsAdmin ? <TriangleAlert className="size-4 text-[#a13a32]" aria-label="Бот не администратор" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="mb-4">
            <RubricPicker value={draft.rubric} onChange={(rubric) => patch({ rubric })} />
          </div>

          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#3c4053]">Текст поста</span>
            <div className="flex gap-1">
              <FormatButton label="Жирный" onClick={() => wrapSelection("**")}>
                <Bold className="size-4" />
              </FormatButton>
              <FormatButton label="Курсив" onClick={() => wrapSelection("*")}>
                <Italic className="size-4" />
              </FormatButton>
              <FormatButton label="Ссылка" onClick={() => wrapSelection("[", "](https://wesetup.ru/)", "текст ссылки")}>
                <Link2 className="size-4" />
              </FormatButton>
            </div>
          </div>
          <textarea
            ref={textRef}
            value={draft.text}
            onChange={(event) => patch({ text: event.target.value })}
            rows={9}
            placeholder={"**Заголовок поста**\n\nО чём рассказать подписчикам: польза, новинка, акция…"}
            className="w-full resize-y rounded-2xl border border-[#dcdfed] bg-white px-4 py-3 text-[14px] leading-[1.6] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
          />
          <div className="mt-1 flex justify-between text-[12px] text-[#9b9fb3]">
            <span>**жирный**, *курсив*, [текст](ссылка)</span>
            <span className={cn("tabular-nums", textLength > MAX_POST_TEXT_LIMIT && "font-medium text-[#a13a32]")}>
              {textLength} / {MAX_POST_TEXT_LIMIT}
            </span>
          </div>

          <div className="mt-5">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Картинки</span>
            <div className="flex flex-wrap gap-2">
              {draft.images.map((path) => (
                <div key={path} className="group relative size-20 overflow-hidden rounded-2xl border border-[#ececf4] bg-[#fafbff]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/uploads/${path}`} alt="" className="size-full object-cover" />
                  <button
                    type="button"
                    aria-label="Убрать картинку"
                    onClick={() => patch({ images: draft.images.filter((item) => item !== path) })}
                    className="absolute right-1 top-1 rounded-full bg-[#0b1024]/70 p-1 text-white opacity-90 transition-opacity duration-150 hover:opacity-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
              {draft.images.length < MAX_POST_IMAGES_LIMIT ? (
                <label className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] text-[11px] text-[#6f7282] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]">
                  {busy === "upload" ? <Loader2 className="size-5 animate-spin text-[#5566f6]" /> : <ImagePlus className="size-5 text-[#5566f6]" />}
                  Добавить
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    multiple
                    className="sr-only"
                    disabled={busy === "upload"}
                    onChange={(event) => {
                      void uploadImages(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </label>
              ) : null}
            </div>
            <p className="mt-1.5 text-[12px] text-[#9b9fb3]">JPG, PNG, WebP или GIF до 10 МБ, до {MAX_POST_IMAGES_LIMIT} штук.</p>
            {draft.images.length < MAX_POST_IMAGES_LIMIT && !editingSent ? (
              <TemplateBuilder
                text={draft.text}
                images={draft.images}
                rubricLabel={rubricOf(WESETUP_BRAND, draft.rubric)?.label ?? ""}
                onCreated={(path) => setDraft((current) => ({ ...current, images: [path, ...current.images].slice(0, MAX_POST_IMAGES_LIMIT) }))}
              />
            ) : null}
            {!editingSent ? (
              <PhotoRegenerator
                text={draft.text}
                onCreated={(path) => setDraft((current) => ({ ...current, images: [path, ...current.images.slice(1)].slice(0, MAX_POST_IMAGES_LIMIT), media: [] }))}
              />
            ) : null}
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Кнопка под постом</span>
              <input className={INPUT} value={draft.buttonText} maxLength={64} placeholder="Попробовать бесплатно" onChange={(event) => patch({ buttonText: event.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Куда ведёт кнопка</span>
              <input className={INPUT} value={draft.buttonUrl} placeholder="https://wesetup.ru/register" onChange={(event) => patch({ buttonUrl: event.target.value })} />
            </label>
          </div>

          <label className="mt-3 block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Метка кампании (utm_campaign)</span>
            <input className={INPUT} value={draft.campaign} maxLength={60} placeholder="intro" onChange={(event) => patch({ campaign: event.target.value.replace(/[^a-z0-9_-]/gi, "") })} />
            <span className="mt-1 block text-[12px] text-[#9b9fb3]">
              Ссылки на wesetup.ru получат utm_source=max, utm_medium=social и эту метку.
            </span>
          </label>

          <SendOptionsBox value={draft} onChange={(next) => patch(next)} editingSent={editingSent} />

          {telegramSplit ? (
            <p className="mt-4 rounded-2xl bg-[#e8f4fd] px-4 py-2.5 text-[13px] leading-[1.5] text-[#1d6fa5]">
              В Telegram под альбомом нельзя поставить кнопку, а подпись к фото — до 1024 знаков. Поэтому там сначала выйдут
              картинки, следом — текст с кнопкой. В MAX всё будет одним постом.
            </p>
          ) : null}
          {editingSent && telegramSelected ? (
            <p className="mt-4 rounded-2xl bg-[#e8f4fd] px-4 py-2.5 text-[13px] leading-[1.5] text-[#1d6fa5]">
              В Telegram у вышедшего поста меняются текст и кнопка. Картинки заменить нельзя — для этого удалите пост и
              опубликуйте заново.
            </p>
          ) : null}

          <div className="mt-6 flex flex-col gap-3 border-t border-[#ececf4] pt-5">
            {editingSent ? (
              <button type="button" className={BTN_PRIMARY} disabled={!canSubmit} onClick={() => void submit("publish")}>
                {busy === "publish" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Сохранить изменения в канале
              </button>
            ) : (
              <>
                <button type="button" className={BTN_PRIMARY} disabled={!canSubmit} onClick={() => setConfirm({ kind: "publish" })}>
                  {busy === "publish" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  Опубликовать сейчас
                </button>
                <div className="flex flex-wrap gap-1.5">
                  {quickTimes(new Date()).map((slot) => (
                    <button
                      key={slot.label}
                      type="button"
                      onClick={() => patch({ scheduledAt: slot.value })}
                      className={cn(
                        "rounded-full px-3 py-1.5 text-[12px] transition-colors duration-150",
                        draft.scheduledAt === slot.value ? "bg-[#5566f6] text-white" : "bg-[#f5f6ff] text-[#3848c7] hover:bg-[#eef1ff]",
                      )}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="datetime-local"
                    aria-label="Дата и время публикации"
                    className={cn(INPUT, "sm:flex-1")}
                    value={draft.scheduledAt}
                    min={toLocalInput(new Date().toISOString())}
                    onChange={(event) => patch({ scheduledAt: event.target.value })}
                  />
                  <button type="button" className={BTN_OUTLINE} disabled={!canSubmit} onClick={() => void submit("schedule")}>
                    {busy === "schedule" ? <Loader2 className="size-4 animate-spin" /> : <CalendarClock className="size-4 text-[#5566f6]" />}
                    Запланировать
                  </button>
                  <button type="button" className={BTN_OUTLINE} disabled={!canSubmit} onClick={() => void submit("draft")}>
                    {busy === "draft" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4 text-[#5566f6]" />}
                    {draft.editingId ? "Сохранить черновиком" : "В черновики"}
                  </button>
                </div>
              </>
            )}
            {!selected.length ? (
              <p className="text-[13px] text-[#a13a32]">
                {usable.length ? t("selectChannel") : t("connectChannel")}
              </p>
            ) : (
              <p className="text-[12px] text-[#6f7282]">
                {editingSent
                  ? "Пост заменится в уже вышедшем сообщении — подписчики увидят новую версию."
                  : `Пост выйдет ${selected.length > 1 ? "в каналах" : "в канале"} ${selectedNames} от имени канала. Запланированные публикуются сами в выбранную минуту — страницу можно закрыть.`}
              </p>
            )}
          </div>
        </section>

        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          <button type="button" className={BTN_OUTLINE} onClick={() => selectTab("media")}>{t("chooseMedia")}</button>
          <p className="text-sm text-[#6f7282]">VK: фото/MP4, CTA добавляется текстовой ссылкой. Instagram: JPEG/MP4 Reels или карусель до 10 вложений; ссылки в подписи не кликаются. MP4 до 24 МБ; готовность проверяется до 5 раз с интервалом в минуту. Опрос, аудио, закрепление, тишина и запрет пересылки — по возможностям Telegram/MAX. Ограничения проверяются до планирования.</p>
          {draft.media?.length ? <div>{draft.media.map(item=><button key={item.path} type="button" onClick={()=>patch({media:draft.media?.filter(m=>m!==item)})}>Убрать медиа: {item.path}</button>)}</div> : null}
          <details className={CARD}><summary>Опрос или викторина Telegram</summary><p className="text-sm text-[#6f7282]">На других площадках опрос будет отклонён. Вопрос публикуется без вложений; текст поста остаётся в истории.</p><textarea aria-label="Вопрос опроса" value={draft.poll?.question ?? ""} onChange={e=>patch({poll:e.target.value?{question:e.target.value,options:draft.poll?.options??["Да","Нет"],quiz:false,anonymous:true,multiple:false}:null})}/>{draft.poll && <><textarea aria-label="Варианты ответа, по одному в строке" value={draft.poll.options.join("\n")} onChange={e=>patch({poll:{...draft.poll!,options:e.target.value.split("\n")}})}/><label><input type="checkbox" checked={draft.poll.quiz} onChange={e=>patch({poll:{...draft.poll!,quiz:e.target.checked,correctOption:0}})}/>Викторина</label>{draft.poll.quiz && <input aria-label="Номер правильного ответа, начиная с 1" type="number" inputMode="numeric" min="1" max={draft.poll.options.length} value={(draft.poll.correctOption??0)+1} onChange={e=>patch({poll:{...draft.poll!,correctOption:Number(e.target.value)-1}})}/>}</>}</details>
          <button type="button" className={INPUT} onClick={async()=>{const r=await fetch("/api/root/max-channel/links",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:draft.text,buttonUrl:draft.buttonUrl})});const j=await r.json();toast.info(j.results?.map((l:{url:string;ok:boolean;error?:string})=>`${l.url}: ${l.ok?"доступна":l.error}`).join("; ") || j.error || "Ссылок нет");}}>Проверить ссылки</button>
          <SmmQualityPanel draft={draft} onText={(text) => patch({ text })} />
          <button type="button" className={INPUT} disabled={Boolean(busy)} onClick={()=>{if(window.confirm("Подтверждаю текущую версию и беру на себя замечания качества или временно недоступные публичные ссылки. Локальные адреса и согласование обходить нельзя. Опубликовать?"))void submit("publish",true);}}>Опубликовать с явным подтверждением</button>
          <div className={SECTION_LABEL}>Как увидят подписчики</div>
          <PostPreview channelTitle={selected[0]?.title ?? "Канал WeSetup"} draft={draft} />
        </aside>
      </div>


<CampaignPanel section="editor" visible={editorOpen} channels={channels} text={draft.text} onText={(text) => patch({ text })} onEdit={startEdit} onImage={path=>patch({images:[path],media:[]})} />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirm?.kind === "publish"}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          setConfirm(null);
          await submit("publish");
        }}
        title="Опубликовать пост сейчас?"
        variant="info"
        icon={Send}
        bullets={[
          { label: `Пост сразу выйдет ${selected.length > 1 ? "в каналах" : "в канале"} ${selectedNames}`, tone: "info" },
          { label: "Подписчики получат уведомление" },
          { label: "Потом пост можно исправить или удалить отсюда же" },
        ]}
        confirmLabel="Опубликовать"
      />
      <ConfirmDialog
        open={confirm?.kind === "gate"}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const target = confirm?.kind === "gate" ? confirm : null;
          setConfirm(null);
          if (target) await target.retry();
        }}
        title="Проверка качества против публикации"
        variant="danger"
        icon={TriangleAlert}
        bullets={[
          { label: confirm?.kind === "gate" ? confirm.message : "", tone: "warn" },
          { label: "Лучше нажать «Починить всё» в панели качества справа" },
          { label: "Если всё равно публикуем — отметим, кто подтвердил" },
        ]}
        confirmLabel="Опубликовать всё равно"
      />
      <ConfirmDialog
        open={confirm?.kind === "delete"}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const target = confirm?.kind === "delete" ? confirm.post : null;
          setConfirm(null);
          if (target) await removePost(target);
        }}
        title={confirm?.kind === "delete" && confirm.post.status === "sent" ? "Удалить пост из канала?" : "Удалить пост?"}
        variant="danger"
        icon={Trash2}
        bullets={
          confirm?.kind === "delete" && confirm.post.status === "sent"
            ? [
                {
                  label: `Пост исчезнет из канала ${CHANNEL_PLATFORM_LABELS[channels.find((item) => item.id === confirm.post.channelId)?.platform ?? "max"]} у всех подписчиков`,
                  tone: "warn",
                },
                { label: "В истории здесь он останется с отметкой «Удалён из канала»" },
              ]
            : [{ label: "Черновик пропадёт без возможности восстановить", tone: "warn" }]
        }
        confirmLabel="Удалить"
      />
    </div>
  );
}

function FormatButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-xl text-[#3c4053] transition-colors duration-150 hover:bg-[#f5f6ff] hover:text-[#3848c7]"
    >
      {children}
    </button>
  );
}

function ConnectionCard({
  bots,
  channels,
  busy,
  onDiscover,
  onConnectTelegram,
  onToggleAnnounce,
}: {
  bots: Props["bots"];
  channels: ChannelView[];
  busy: string | null;
  onDiscover: () => void;
  onConnectTelegram: (ref: string) => void;
  onToggleAnnounce: (channel: ChannelView) => void;
}) {
  const [telegramRef, setTelegramRef] = useState("@wesetup");
  const maxBot = bots.max;
  const tgBot = bots.telegram;
  const maxChannels = channels.filter((channel) => channel.platform === "max");
  const tgChannels = channels.filter((channel) => channel.platform === "telegram");
  const tgReady = tgChannels.some((channel) => !channel.removed && channel.botIsAdmin);
  const maxReady = maxChannels.some((channel) => !channel.removed && channel.botIsAdmin);
  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={cn(SECTION_LABEL, "mb-0")}>Подключение</div>
        <button type="button" className={BTN_SMALL} disabled={busy === "discover"} onClick={onDiscover}>
          {busy === "discover" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4 text-[#5566f6]" />}
          Обновить каналы
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PlatformBlock
          platform="telegram"
          bot={tgBot}
          envHint="TELEGRAM_CHANNEL_BOT_TOKEN"
          fallbackHint="основной бот WeSetup (TELEGRAM_BOT_TOKEN)"
          channels={tgChannels}
          busy={busy}
          onToggleAnnounce={onToggleAnnounce}
        >
          {tgBot.info ? (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                onConnectTelegram(telegramRef);
              }}
            >
              <input
                className={cn(INPUT, "h-10")}
                value={telegramRef}
                aria-label="Канал Telegram"
                placeholder="@wesetup или t.me/wesetup"
                onChange={(event) => setTelegramRef(event.target.value)}
              />
              <button type="submit" className={cn(BTN_SMALL, "h-10 shrink-0")} disabled={!telegramRef.trim() || busy === "connect-telegram"}>
                {busy === "connect-telegram" ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4 text-[#5566f6]" />}
                {tgChannels.length ? "Проверить" : "Подключить"}
              </button>
            </form>
          ) : null}
          {!tgReady ? (
            <ol className="mt-3 space-y-1 rounded-2xl bg-[#f5f6ff] px-4 py-3 text-[13px] leading-[1.55] text-[#3c4053]">
              <li>
                1. В Telegram откройте канал → «Управление каналом» → «Администраторы» → «Добавить администратора» и найдите
                бота{tgBot.info?.username ? <b> @{tgBot.info.username}</b> : " (имя появится после подключения токена)"}.
              </li>
              <li>2. Оставьте право «Публикация сообщений» (и «Изменение» с «Удалением» — чтобы править посты отсюда).</li>
              <li>3. Впишите канал выше и нажмите «Подключить».</li>
            </ol>
          ) : null}
        </PlatformBlock>

        <PlatformBlock
          platform="max"
          bot={maxBot}
          envHint="MAX_CHANNEL_BOT_TOKEN"
          fallbackHint="основной бот WeSetup в MAX (MAX_BOT_TOKEN)"
          channels={maxChannels}
          busy={busy}
          onToggleAnnounce={onToggleAnnounce}
        >
          {!maxReady ? (
            <ol className="mt-3 space-y-1 rounded-2xl bg-[#f5f6ff] px-4 py-3 text-[13px] leading-[1.55] text-[#3c4053]">
              <li>
                1. В MAX откройте канал → «Настройки» → «Администраторы» → «Добавить» и найдите бота
                {maxBot.info?.username ? <b> @{maxBot.info.username}</b> : " (имя появится после подключения токена)"}.
              </li>
              <li>2. Разрешите ему публиковать, изменять и удалять сообщения.</li>
              <li>3. {maxBot.separate ? "Нажмите «Обновить каналы»" : "Канал появится здесь сам через пару секунд — обновите страницу"}.</li>
            </ol>
          ) : null}
        </PlatformBlock>
      </div>
    </section>
  );
}

function PlatformBlock({
  platform,
  bot,
  envHint,
  fallbackHint,
  channels,
  busy,
  onToggleAnnounce,
  children,
}: {
  platform: ChannelPlatform;
  bot: BotState;
  envHint: string;
  fallbackHint: string;
  channels: ChannelView[];
  busy: string | null;
  onToggleAnnounce: (channel: ChannelView) => void;
  children?: ReactNode;
}) {
  const name = CHANNEL_PLATFORM_LABELS[platform];
  return (
    <div className="rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4">
      <div className="flex items-center gap-2">
        <PlatformBadge platform={platform} />
        <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-[#0b1024]">
          {bot.info ? <CheckCircle2 className="size-4 shrink-0 text-[#116b2a]" /> : <TriangleAlert className="size-4 shrink-0 text-[#a13a32]" />}
          <span className="truncate">
            {bot.info
              ? `Бот «${bot.info.name}»${bot.info.username ? ` (@${bot.info.username})` : ""}`
              : bot.tokenConfigured
                ? `${name} не принял токен бота`
                : `Бот ${name} не подключён`}
          </span>
        </span>
      </div>
      <p className="mt-1 text-[12px] text-[#6f7282]">
        {bot.info
          ? bot.separate
            ? `Отдельный бот для канала (${envHint}).`
            : `Публикует ${fallbackHint}. Отдельный — переменная ${envHint} на сервере.`
          : `Нужен токен бота на сервере: ${envHint}.`}
      </p>

      {channels.length ? (
        <ul className="mt-3 space-y-2">
          {channels.map((channel) => (
            <li key={channel.id} className="rounded-xl border border-[#ececf4] bg-white px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[14px] font-medium text-[#0b1024]">{channel.title}</span>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[12px]",
                    !channel.removed && channel.botIsAdmin ? "bg-[#ecfdf5] text-[#116b2a]" : "bg-[#fff4f2] text-[#a13a32]",
                  )}
                >
                  {channel.removed ? "Бот удалён из канала" : channel.botIsAdmin ? "Можно публиковать" : "Бот не администратор"}
                </span>
              </div>
              {channel.link ? (
                <a href={channel.link} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[12px] text-[#3848c7] hover:underline">
                  {channel.link} <ExternalLink className="size-3 shrink-0" />
                </a>
              ) : null}
              {!channel.removed ? (
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-[13px] text-[#3c4053]">
                  <input
                    type="checkbox"
                    className="size-4 accent-[#5566f6]"
                    checked={channel.announceBlog}
                    disabled={busy === `announce-${channel.id}`}
                    onChange={() => onToggleAnnounce(channel)}
                  />
                  Анонсировать новые статьи блога
                </label>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {children}
    </div>
  );
}

function firstLineOf(text: string): string {
  return text.split("\n").find((line) => line.trim())?.replace(/\*\*|\*|`|~~/g, "") || "Без текста";
}

function PostRow({
  post,
  channel,
  busy,
  onEdit,
  onPublish,
  onDelete,
}: {
  post: PostView;
  channel: ChannelView | null;
  busy: string | null;
  onEdit: () => void;
  onPublish: () => void;
  onDelete: () => void;
}) {
  const when =
    post.status === "sent" || post.status === "deleted"
      ? post.sentAt && `вышел ${formatWhen(post.sentAt)}`
      : post.status === "scheduled" || (post.status === "review" && post.scheduledAt)
        ? `выйдет ${formatWhen(post.scheduledAt)}`
        : `создан ${formatWhen(post.createdAt)}`;
  const firstLine = firstLineOf(post.text);
  const canPublish = post.status === "draft" || post.status === "scheduled" || post.status === "failed";
  const canEdit = post.status !== "sending" && post.status !== "deleted";
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", STATUS_TONE[post.status])}>{MAX_POST_STATUS_LABELS[post.status]}</span>
          <span className="text-[12px] text-[#6f7282]">{when}</span>
          {post.source === "blog" ? <span className="rounded-full bg-[#f5f6ff] px-2.5 py-0.5 text-[12px] text-[#3848c7]">Автоанонс блога</span> : null}
          {post.source === "auto" ? <span className="rounded-full bg-[#f5f6ff] px-2.5 py-0.5 text-[12px] text-[#3848c7]">Автопост ИИ</span> : null}
          {channel ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[#9b9fb3]">
              <PlatformBadge platform={channel.platform} /> {channel.title}
            </span>
          ) : null}
        </div>
        <div className="mt-1 truncate text-[14px] font-medium text-[#0b1024]">{firstLine}</div>
        <div className="flex flex-wrap gap-x-3 text-[12px] text-[#9b9fb3]">
          {post.images.length ? <span>Картинок: {post.images.length}</span> : null}
          {post.qualityScore !== null ? (
            <span className={post.qualityVerdict === "block" ? "text-[#a13a32]" : post.qualityVerdict === "ready" ? "text-[#116b2a]" : "text-[#9a6200]"}>
              Качество {post.qualityScore}/100
            </span>
          ) : null}
          {post.status === "sent" || post.clicks ? <span>Переходов по кнопке: {post.clicks}</span> : null}
          {post.rubric ? <span>{rubricOf(WESETUP_BRAND, post.rubric)?.label ?? post.rubric}</span> : null}
          {post.pin ? <span>Закреплён</span> : null}
          {post.silent ? <span>Без звука</span> : null}
          {post.deleteAt && post.status === "sent" ? <span>Удалится {formatWhen(post.deleteAt)}</span> : null}
        </div>
        {post.error ? <div className="mt-1 text-[13px] text-[#a13a32]">{post.error}</div> : null}
        <PostExtraActions post={post} />
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {post.url ? (
          <a href={post.url} target="_blank" rel="noreferrer" className={BTN_SMALL}>
            <ExternalLink className="size-4 text-[#5566f6]" /> {channel?.platform === "telegram" ? "В Telegram" : "В MAX"}
          </a>
        ) : null}
        {canPublish ? (
          <button type="button" className={BTN_SMALL} disabled={Boolean(busy)} onClick={onPublish}>
            {busy === `publish-${post.id}` ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4 text-[#5566f6]" />}
            {post.status === "failed" ? "Повторить" : "Опубликовать"}
          </button>
        ) : null}
        {canEdit ? (
          <button type="button" className={BTN_SMALL} disabled={Boolean(busy)} onClick={onEdit}>
            <Pencil className="size-4 text-[#5566f6]" /> Изменить
          </button>
        ) : null}
        {post.status !== "sending" && post.status !== "deleted" ? (
          <button
            type="button"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#f3d2cd] bg-[#fff4f2] px-3 text-[13px] font-medium text-[#a13a32] transition-colors duration-150 hover:bg-[#ffe9e5] disabled:opacity-50"
            disabled={Boolean(busy)}
            onClick={onDelete}
          >
            {busy === `delete-${post.id}` ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            Удалить
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** Упрощённый показ markdown MAX: **жирный**, *курсив*, `код`, [текст](ссылка). */
function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^\*[^*]+\*$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    if (/^`[^`]+`$/.test(part)) return <code key={key} className="rounded bg-black/5 px-1 text-[13px]">{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) return <span key={key} className="text-[#3848c7] underline">{link[1]}</span>;
    return <span key={key}>{part}</span>;
  });
}

function PostPreview({ channelTitle, draft }: { channelTitle: string; draft: Draft }) {
  const lines = useMemo(() => draft.text.split("\n"), [draft.text]);
  const hasButton = draft.buttonText.trim() && draft.buttonUrl.trim();
  return (
    <div className="rounded-3xl border border-[#ececf4] bg-[#eef0f6] p-4">
      <div className="overflow-hidden rounded-2xl bg-white shadow-[0_8px_24px_-16px_rgba(11,16,36,0.35)]">
        {draft.images.length ? (
          <div className={cn("grid gap-0.5", draft.images.length > 1 && "grid-cols-2")}>
            {draft.images.slice(0, 4).map((path) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={path} src={`/uploads/${path}`} alt="" className="aspect-[4/3] w-full object-cover" />
            ))}
          </div>
        ) : null}
        <div className="px-4 py-3">
          <div className="mb-1 text-[13px] font-semibold text-[#3848c7]">{channelTitle}</div>
          {draft.text.trim() ? (
            <div className="whitespace-pre-wrap break-words text-[14px] leading-[1.5] text-[#0b1024]">
              {lines.map((line, index) => (
                <div key={index} className={line ? undefined : "h-[1.5em]"}>
                  {renderInline(line, String(index))}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[14px] text-[#9b9fb3]">Здесь появится текст поста</div>
          )}
          <div className="mt-2 text-right text-[11px] text-[#9b9fb3]">
            {new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
      </div>
      {hasButton ? (
        <div className="mt-1.5 rounded-xl bg-white/80 py-2.5 text-center text-[14px] font-medium text-[#3848c7]">{draft.buttonText}</div>
      ) : null}
      {draft.images.length > 4 ? <p className="mt-2 text-center text-[12px] text-[#6f7282]">и ещё {draft.images.length - 4} картинки</p> : null}
    </div>
  );
}
