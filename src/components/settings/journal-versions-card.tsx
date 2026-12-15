"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Eye, History, Loader2, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import type { JournalVersionView, VersionDiff } from "@/lib/journal-versions";

type Detail = { version: JournalVersionView; diff: VersionDiff; employees: Record<string, string> };

const SOFT_BUTTON =
  "h-9 gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] shadow-none hover:bg-[var(--app-veil-hover)]";
const PRIMARY_BUTTON = "h-10 gap-1.5 rounded-xl bg-[#5566f6] px-5 text-[14px] font-medium text-white hover:bg-[#4a5bf0]";

/** Значение ячейки одной строкой: «status: healthy, temperature: 4». */
export function formatCellValue(value: unknown, empty = "—"): string {
  if (value === null || value === undefined) return empty;
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.length ? JSON.stringify(value).slice(0, 80) : empty;
  const parts = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== null && item !== undefined && item !== "")
    .map(([key, item]) => `${key}: ${typeof item === "object" ? JSON.stringify(item) : String(item)}`);
  const text = parts.join(", ");
  if (!text) return empty;
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

/**
 * «Версии журналов» в разделе «Резервные копии» (2026-12-15): ночные копии
 * изменившихся документов и точки возврата перед записью ИИ, удалением и
 * восстановлением. Посмотреть, что изменилось, и вернуть документ.
 */
export function JournalVersionsCard({
  initial,
  timeZone,
}: {
  initial: { items: JournalVersionView[]; hasMore: boolean };
  /** Часовой пояс организации: время копий как в остальном кабинете. */
  timeZone: string;
}) {
  const t = useTranslations("journalVersions");
  const format = useFormatter();
  const [items, setItems] = useState(initial.items);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [query, setQuery] = useState("");
  const [deletedOnly, setDeletedOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<JournalVersionView | null>(null);
  const firstRun = useRef(true);

  async function load(opts: { append?: boolean } = {}) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (deletedOnly) params.set("deleted", "1");
      const last = items.at(-1);
      if (opts.append && last) params.set("before", last.createdAt);
      const response = await fetch(`/api/settings/journal-versions?${params}`);
      const body = (await response.json().catch(() => ({}))) as { items?: JournalVersionView[]; hasMore?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error || t("loadFailed"));
      const next = body.items ?? [];
      setItems((current) => (opts.append ? [...current, ...next] : next));
      setHasMore(body.hasMore === true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- перечитываем при смене фильтров
  }, [query, deletedOnly]);

  async function saveNow() {
    setSaving(true);
    try {
      const response = await fetch("/api/settings/journal-versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snapshot" }),
      });
      const body = (await response.json().catch(() => ({}))) as { created?: number; error?: string };
      if (!response.ok) throw new Error(body.error || t("saveFailed"));
      toast.success(body.created ? t("savedCount", { count: body.created }) : t("savedNothing"));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const when = (iso: string) =>
    format.dateTime(new Date(iso), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone });

  return (
    <section className="rounded-3xl bg-white p-6 md:p-7" data-testid="journal-versions">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-[#0b1024]">
            <History className="size-4 text-[#5566f6]" />
            {t("title")}
          </div>
          <p className="mt-1.5 max-w-[640px] text-[13.5px] leading-relaxed text-[#6f7282]">{t("description")}</p>
        </div>
        <Button type="button" className={SOFT_BUTTON} disabled={saving} onClick={() => void saveNow()} data-testid="journal-versions-save">
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {t("saveNow")}
        </Button>
      </div>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchField value={query} onChange={setQuery} placeholder={t("searchPlaceholder")} ariaLabel={t("searchPlaceholder")} className="sm:max-w-[360px]" />
        <div className={SEGMENT_TRACK_CLASS} role="group" aria-label={t("filterLabel")}>
          <button type="button" className={segmentClass(!deletedOnly)} aria-pressed={!deletedOnly} onClick={() => setDeletedOnly(false)}>
            {t("filterAll")}
          </button>
          <button
            type="button"
            className={segmentClass(deletedOnly)}
            aria-pressed={deletedOnly}
            onClick={() => setDeletedOnly(true)}
            data-testid="journal-versions-deleted"
          >
            {t("filterDeleted")}
          </button>
        </div>
      </div>

      <div className="mt-4">
        {items.length === 0 ? (
          <p className="rounded-2xl bg-[var(--app-veil)] px-6 py-10 text-center text-[13.5px] text-[#6f7282]">
            {loading ? t("loading") : deletedOnly || query ? t("nothingFound") : t("empty")}
          </p>
        ) : (
          <ul className="space-y-1">
            {items.map((item) => (
              <li
                key={item.id}
                data-version={item.id}
                className="flex flex-col gap-2 rounded-2xl px-3 py-3 hover:bg-[var(--app-veil-hover)] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-[14px] text-[#0b1024]">
                    <span className="font-semibold">{item.journalName}</span>
                    <span className="truncate text-[#3c4053]">{item.title}</span>
                    {item.documentDeleted ? <span className="text-[12px] font-medium text-[#d2453d]">{t("deleted")}</span> : null}
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#6f7282]">
                    {[
                      when(item.createdAt),
                      t(`reasons.${item.reason}`),
                      item.actorName,
                      item.buildingName,
                      t("cells", { count: item.entryCount }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" className={SOFT_BUTTON} onClick={() => setDetailId(item.id)} data-testid="journal-version-view">
                    <Eye className="size-4" />
                    {t("view")}
                  </Button>
                  <Button type="button" className={SOFT_BUTTON} onClick={() => setRestoreTarget(item)} data-testid="journal-version-restore">
                    <RotateCcw className="size-4" />
                    {t("restore")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {hasMore && items.length > 0 ? (
          <div className="mt-3 flex justify-center">
            <Button type="button" className={SOFT_BUTTON} disabled={loading} onClick={() => void load({ append: true })}>
              {loading ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("more")}
            </Button>
          </div>
        ) : null}
      </div>

      <VersionDetailDialog
        timeZone={timeZone}
        versionId={detailId}
        onClose={() => setDetailId(null)}
        onRestore={(version) => {
          setDetailId(null);
          setRestoreTarget(version);
        }}
      />
      <RestoreDialog timeZone={timeZone} target={restoreTarget} onClose={() => setRestoreTarget(null)} onRestored={() => void load()} />
    </section>
  );
}

function VersionDetailDialog(props: {
  timeZone: string;
  versionId: string | null;
  onClose: () => void;
  onRestore: (version: JournalVersionView) => void;
}) {
  const t = useTranslations("journalVersions");
  const format = useFormatter();
  // Ответ привязан к id версии: при открытии другой версии старый не показывается.
  const [loaded, setLoaded] = useState<{ id: string; detail: Detail | null } | null>(null);
  const current = loaded && loaded.id === props.versionId ? loaded : null;
  const detail = current?.detail ?? null;
  const failed = current !== null && current.detail === null;

  useEffect(() => {
    const versionId = props.versionId;
    if (!versionId) return;
    let cancelled = false;
    fetch(`/api/settings/journal-versions/${encodeURIComponent(versionId)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("load failed");
        return (await response.json()) as Detail;
      })
      .then((body) => {
        if (!cancelled) setLoaded({ id: versionId, detail: body });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ id: versionId, detail: null });
      });
    return () => {
      cancelled = true;
    };
  }, [props.versionId]);

  const diff = detail?.diff;
  return (
    <Dialog open={props.versionId !== null} onOpenChange={(open) => (open ? null : props.onClose())}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>{detail ? `${detail.version.journalName} · ${detail.version.title}` : t("detailTitle")}</DialogTitle>
          {detail ? (
            <DialogDescription>
              {t("detailSubtitle", {
                date: format.dateTime(new Date(detail.version.createdAt), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: props.timeZone }),
                reason: t(`reasons.${detail.version.reason}`),
              })}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {failed ? (
          <p className="py-6 text-center text-[13.5px] text-[#d2453d]">{t("loadFailed")}</p>
        ) : !detail || !diff ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-5 animate-spin text-[#6f7282]" />
          </div>
        ) : (
          <div className="space-y-4" data-testid="journal-version-detail">
            {diff.documentDeleted ? (
              <p className="rounded-2xl bg-[#fdf2f2] px-4 py-3 text-[13.5px] text-[#9b1c1c]">{t("diff.deletedDocument")}</p>
            ) : diff.changed + diff.missing + diff.added === 0 && !diff.documentChanged ? (
              <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[13.5px] text-[#3c4053]">{t("diff.same")}</p>
            ) : null}
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ["changed", diff.changed],
                  ["missing", diff.missing],
                  ["added", diff.added],
                  ["same", diff.same],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="rounded-2xl bg-[var(--app-veil)] px-3 py-2.5">
                  <dt className="text-[12px] text-[#6f7282]">{t(`diff.${key}`)}</dt>
                  <dd className="text-[18px] font-semibold tabular-nums text-[#0b1024]">{value}</dd>
                </div>
              ))}
            </dl>
            {diff.documentChanged ? (
              <p className="text-[13px] text-[#3c4053]">
                {t("diff.documentChanged", { fields: diff.changedFields.map((field) => t(`fields.${field}`)).join(", ") })}
              </p>
            ) : null}
            {diff.samples.length > 0 ? (
              <div className="max-h-[320px] overflow-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] text-[#6f7282]">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">{t("diff.employee")}</th>
                      <th className="py-1.5 pr-3 font-medium">{t("diff.date")}</th>
                      <th className="py-1.5 pr-3 font-medium">{t("diff.inVersion")}</th>
                      <th className="py-1.5 font-medium">{t("diff.now")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.samples.map((sample) => (
                      <tr key={`${sample.employeeId}-${sample.date}-${sample.kind}`} className="align-top">
                        <td className="py-1.5 pr-3 text-[#0b1024]">{detail.employees[sample.employeeId] ?? t("diff.unknownEmployee")}</td>
                        <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-[#3c4053]">
                          {format.dateTime(new Date(`${sample.date}T00:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" })}
                        </td>
                        <td className="py-1.5 pr-3 text-[#3c4053]">{formatCellValue(sample.before, t("diff.empty"))}</td>
                        <td className="py-1.5 text-[#3c4053]">{formatCellValue(sample.now, t("diff.empty"))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {diff.changed + diff.missing + diff.added > diff.samples.length ? (
                  <p className="mt-2 text-[12px] text-[#6f7282]">{t("diff.moreRows", { count: diff.changed + diff.missing + diff.added - diff.samples.length })}</p>
                ) : null}
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" className={PRIMARY_BUTTON} onClick={() => props.onRestore(detail.version)}>
                <RotateCcw className="size-4" />
                {t("restore")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RestoreDialog(props: {
  timeZone: string;
  target: JournalVersionView | null;
  onClose: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations("journalVersions");
  const format = useFormatter();
  const [keepNewer, setKeepNewer] = useState(true);
  const [busy, setBusy] = useState(false);
  const target = props.target;

  useEffect(() => {
    if (target) setKeepNewer(true);
  }, [target]);

  async function restore() {
    if (!target) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/settings/journal-versions/${encodeURIComponent(target.id)}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keepNewer }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        recreated?: boolean;
        created?: number;
        updated?: number;
        removed?: number;
        skipped?: number;
      };
      if (!response.ok) throw new Error(body.error || t("restoreFailed"));
      const cells = (body.created ?? 0) + (body.updated ?? 0);
      toast.success(body.recreated ? t("restoredRecreated", { count: cells }) : t("restoredDone", { count: cells }));
      if (body.skipped) toast.message(t("restoredSkipped", { count: body.skipped }));
      props.onClose();
      props.onRestored();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("restoreFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open || busy ? null : props.onClose())}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t("restoreTitle")}</DialogTitle>
          {target ? (
            <DialogDescription>
              {t("restoreSubtitle", {
                journal: target.journalName,
                title: target.title,
                date: format.dateTime(new Date(target.createdAt), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: props.timeZone }),
              })}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {target ? (
          <div className="space-y-4" data-testid="journal-version-restore-dialog">
            <ul className="space-y-1.5 text-[13.5px] text-[#3c4053]">
              <li>{target.documentDeleted ? t("restoreBulletRecreate") : t("restoreBulletReplace")}</li>
              <li>{t("restoreBulletBackup")}</li>
            </ul>
            {target.documentDeleted ? null : (
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3">
                <Checkbox
                  checked={keepNewer}
                  onCheckedChange={(value) => setKeepNewer(value === true)}
                  className="mt-0.5"
                  data-testid="journal-version-keep-newer"
                />
                <span>
                  <span className="block text-[13.5px] font-medium text-[#0b1024]">{t("keepNewer")}</span>
                  <span className="block text-[12.5px] text-[#6f7282]">{keepNewer ? t("keepNewerOn") : t("keepNewerOff")}</span>
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" className={SOFT_BUTTON} disabled={busy} onClick={props.onClose}>
                {t("cancel")}
              </Button>
              <Button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void restore()} data-testid="journal-version-restore-confirm">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
                {t("restoreConfirm")}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
