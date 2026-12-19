"use client";

import { Lightbulb, MessageSquareQuote, Plus, ThumbsUp } from "lucide-react";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SkeletonList } from "@/components/ui/skeleton";
import { FORMAT_LOCALES, type Locale } from "@/i18n/locales";
import {
  IDEA_DESCRIPTION_MAX,
  IDEA_TITLE_MAX,
  type IdeaFilter,
  type IdeaSort,
  type IdeaStatus,
} from "@/lib/ideas/rules";

type Idea = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  votes: number;
  adminNote: string | null;
  createdAt: string;
  statusChangedAt: string | null;
  mine: boolean;
  voted: boolean;
};

const STATUS_TONE: Record<IdeaStatus, string> = {
  new: "bg-[#f5f6ff] text-[#3848c7]",
  planned: "bg-[#fff8eb] text-[#b25f00]",
  in_progress: "bg-[#eef1ff] text-[#3848c7]",
  done: "bg-[#ecfdf5] text-[#116b2a]",
  declined: "bg-[#f4f4f7] text-[#6f7282]",
};

// Сортировка и фильтр — сегменты: выбор один, заливка перетекает (`ui/segment-styles.ts`).
const CHIP_ON = segmentClass(true);
const CHIP_OFF = segmentClass(false);
const INPUT =
  "w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[15px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(FORMAT_LOCALES[locale as Locale] ?? FORMAT_LOCALES.ru, { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function IdeasClient() {
  const t = useTranslations("ideasUi.ideasClient");
  const locale = useLocale();
  const statusLabels: Record<IdeaStatus, string> = {
    new: t("statusNew"),
    planned: t("statusPlanned"),
    in_progress: t("statusInProgress"),
    done: t("statusDone"),
    declined: t("statusDeclined"),
  };
  const statusHints: Record<IdeaStatus, string> = {
    new: t("hintNew"),
    planned: t("hintPlanned"),
    in_progress: t("hintInProgress"),
    done: t("hintDone"),
    declined: t("hintDeclined"),
  };
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [doneCount, setDoneCount] = useState(0);
  const [canPost, setCanPost] = useState(false);
  const [sort, setSort] = useState<IdeaSort>("top");
  const [filter, setFilter] = useState<IdeaFilter>("open");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [voting, setVoting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/ideas?sort=${sort}&filter=${filter}`);
      const data = (await response.json()) as { ideas: Idea[]; doneCount: number; canPost: boolean };
      setIdeas(data.ideas ?? []);
      setDoneCount(data.doneCount ?? 0);
      setCanPost(Boolean(data.canPost));
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [sort, filter, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function vote(idea: Idea) {
    setVoting(idea.id);
    try {
      const response = await fetch(`/api/ideas/${idea.id}/vote`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as { voted?: boolean; votes?: number; error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? t("voteFailed"));
      setIdeas((prev) => prev.map((i) => (i.id === idea.id ? { ...i, voted: Boolean(data?.voted), votes: data?.votes ?? i.votes } : i)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("error"));
    } finally {
      setVoting(null);
    }
  }

  async function submit() {
    setSubmitting(true);
    try {
      const response = await fetch("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description }),
      });
      const data = (await response.json().catch(() => null)) as { idea?: Idea; error?: string } | null;
      if (!response.ok || !data?.idea) throw new Error(data?.error ?? t("submitFailed"));
      toast.success(t("submitted"));
      setOpen(false);
      setTitle("");
      setDescription("");
      setSort("new");
      setFilter("open");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("error"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className={SEGMENT_TRACK_CLASS} role="tablist" aria-label={t("sortLabel")}>
          <button type="button" role="tab" aria-selected={sort === "top"} onClick={() => setSort("top")} className={sort === "top" ? CHIP_ON : CHIP_OFF}>
            {t("sortTop")}
          </button>
          <button type="button" role="tab" aria-selected={sort === "new"} onClick={() => setSort("new")} className={sort === "new" ? CHIP_ON : CHIP_OFF}>
            {t("sortNew")}
          </button>
        </div>
        <span className="mx-1 hidden h-6 w-px bg-[#ececf4] sm:block" />
        <div className={SEGMENT_TRACK_CLASS} role="tablist" aria-label={t("filterLabel")}>
          <button type="button" role="tab" aria-selected={filter === "open"} onClick={() => setFilter("open")} className={filter === "open" ? CHIP_ON : CHIP_OFF}>
            {t("filterOpen")}
          </button>
          <button type="button" role="tab" aria-selected={filter === "done"} onClick={() => setFilter("done")} className={filter === "done" ? CHIP_ON : CHIP_OFF}>
            {t("filterDone")}{doneCount > 0 ? ` · ${doneCount}` : ""}
          </button>
          <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")} className={filter === "all" ? CHIP_ON : CHIP_OFF}>
            {t("filterAll")}
          </button>
        </div>
        {canPost ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="ml-auto inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0]"
          >
            <Plus className="size-4" />
            {t("suggest")}
          </button>
        ) : null}
      </div>

      {loading ? (
        // Скелет карточек идей — как у остальных разделов, вместо строки
        // «Загружаем…», которую сменял список другой высоты.
        <div aria-busy="true" aria-live="polite">
          <span className="sr-only">{t("loading")}</span>
          <SkeletonList rows={4} height={104} className="space-y-3" />
        </div>
      ) : ideas.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-14 text-center">
          <div className="text-[15px] font-medium text-[#0b1024]">
            {filter === "done" ? t("emptyDone") : t("emptyAll")}
          </div>
          <p className="mx-auto mt-1.5 max-w-[360px] text-[13px] text-[#6f7282]">
            {t("emptyHint")}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {ideas.map((idea) => {
            const status = idea.status as IdeaStatus;
            const closed = status === "done" || status === "declined";
            return (
              <li key={idea.id} data-testid="idea-card" className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
                <div className="flex items-start gap-4">
                  {/* Голосуют те, кто может предлагать идеи (руководитель с правом
                      управлять работой); остальные видят только число голосов. */}
                  {canPost ? (
                  <button
                    type="button"
                    onClick={() => void vote(idea)}
                    disabled={closed || voting === idea.id}
                    aria-pressed={idea.voted}
                    aria-label={idea.voted ? t("removeVote") : t("support")}
                    title={closed ? t("votingClosed") : idea.voted ? t("votedHint") : t("support")}
                    className={`flex w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl border py-2.5 transition-colors disabled:opacity-60 ${
                      idea.voted
                        ? "border-[#5566f6] bg-[#5566f6] text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)]"
                        : "border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                    }`}
                  >
                    <ThumbsUp className="size-4" />
                    <span className="text-[15px] font-semibold tabular-nums">{idea.votes}</span>
                  </button>
                  ) : (
                    <div className="flex w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl bg-[var(--app-veil)] py-2.5 text-[#0b1024]">
                      <ThumbsUp className="size-4" />
                      <span className="text-[15px] font-semibold tabular-nums">{idea.votes}</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-semibold text-[#0b1024]">{idea.title}</h3>
                      <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${STATUS_TONE[status] ?? STATUS_TONE.new}`} title={statusHints[status]}>
                        {statusLabels[status] ?? idea.status}
                      </span>
                      {idea.mine ? <span className="rounded-full bg-[#ecfdf5] px-2.5 py-0.5 text-[12px] text-[#116b2a]">{t("mine")}</span> : null}
                    </div>
                    {idea.description ? (
                      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#3c4053]">{idea.description}</p>
                    ) : null}
                    {idea.adminNote ? (
                      <div className="mt-2.5 flex items-start gap-2 rounded-2xl bg-[#fafbff] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#3c4053]">
                        <MessageSquareQuote className="mt-0.5 size-4 shrink-0 text-[#5566f6]" />
                        <span>
                          <span className="font-medium text-[#0b1024]">{t("adminNoteLabel")}</span> {idea.adminNote}
                        </span>
                      </div>
                    ) : null}
                    <div className="mt-2 text-[12px] text-[#9b9fb3]">
                      {formatDate(idea.createdAt, locale)}
                      {idea.statusChangedAt ? ` · ${t("statusFrom", { date: formatDate(idea.statusChangedAt, locale) })}` : ""}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[520px] rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[18px] font-semibold text-[#0b1024]">
              <Lightbulb className="size-5 text-[#5566f6]" />
              {t("suggest")}
            </DialogTitle>
            <DialogDescription className="text-[13.5px] text-[#6f7282]">
              {t("dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, IDEA_TITLE_MAX))}
              placeholder={t("titlePlaceholder")}
              aria-label={t("titleLabel")}
              className={`h-12 ${INPUT}`}
              autoFocus
            />
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, IDEA_DESCRIPTION_MAX))}
              placeholder={t("descriptionPlaceholder")}
              aria-label={t("descriptionLabel")}
              rows={5}
              className={`py-3 ${INPUT}`}
            />
            <div className="text-right text-[12px] text-[#9b9fb3]">
              {title.length}/{IDEA_TITLE_MAX} · {description.length}/{IDEA_DESCRIPTION_MAX}
            </div>
          </div>
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={submitting || title.trim().length < 5}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0] disabled:opacity-50"
            >
              {submitting ? t("sending") : t("send")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
