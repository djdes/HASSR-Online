"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileUp, Loader2, ScanText } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downscaleImageFile } from "@/lib/ai-vision/downscale";
import { SCAN_MAX_PAGES, SCAN_TEXT_KEYS, type ScanSectionKey } from "@/lib/ppk/scan-import";
import type { ScanPreviewItem } from "@/lib/ppk/scan-import-apply";
import type { ScanImportView } from "@/lib/ppk/scan-import-state";
import { PPK_BUTTON_OUTLINE_CLASS, PPK_BUTTON_PRIMARY_CLASS, PPK_BUTTON_TEXT_DANGER_CLASS } from "./ppk-ui";

/**
 * «Загрузить готовую программу» на обзоре ППК (2026-12-05): сканы бумажной
 * программы → распознавание очередью ИИ-диспетчера (по 4 страницы) →
 * предпросмотр с галочками → запись в разделы. Пустые разделы отмечены
 * сразу, заполненные — по галочке (их содержимое заменяется).
 * Распознавание идёт, пока окно открыто: оно опрашивает сервер раз в 4 с.
 */

type ImportData = ScanImportView & { preview: ScanPreviewItem[] };

const POLL_MS = 4000;
const API = "/api/production-control/import";
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const KNOWN_ERRORS = ["worker_outdated", "not_configured", "all_batches_failed", "pages_missing", "queue_unavailable"] as const;
type ErrorKey = (typeof KNOWN_ERRORS)[number] | "generic";

const isText = (key: ScanSectionKey) => (SCAN_TEXT_KEYS as readonly string[]).includes(key);

export function PpkScanImport() {
  const t = useTranslations("productionControl.scanImport");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ImportData | null>(null);
  const [busy, setBusy] = useState<null | "upload" | "start" | "apply" | "reset">(null);
  const [uploading, setUploading] = useState<string | null>(null);
  // Ticks the user changed, per import; the rest follow the server's default (empty sections ticked).
  const [overrides, setOverrides] = useState<{ id: string; values: Partial<Record<ScanSectionKey, boolean>> }>({ id: "", values: {} });
  const fileInput = useRef<HTMLInputElement>(null);
  const accept = setData;

  const refresh = useCallback(async () => {
    const response = await fetch(API, { cache: "no-store" }).catch(() => null);
    if (!response?.ok) return;
    const body = (await response.json().catch(() => null)) as { import?: ImportData | null } | null;
    if (body) accept(body.import ?? null);
  }, [accept]);

  // The overview row shows a running or recognized import left from last time.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const status = data?.status ?? null;
  useEffect(() => {
    if (!open || status !== "running") return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, status, refresh]);

  const call = async (url: string, init: RequestInit): Promise<ImportData | null | undefined> => {
    const response = await fetch(url, init).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { import?: ImportData | null; error?: string } | null;
    if (!response?.ok) {
      toast.error(body?.error ?? t("failed"));
      return undefined;
    }
    return body?.import ?? null;
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length || busy) return;
    setBusy("upload");
    try {
      for (const file of Array.from(files)) {
        setUploading(file.name);
        let body: Blob = file;
        let name = file.name;
        if (file.type.startsWith("image/")) {
          try {
            body = await downscaleImageFile(file, { maxPx: 2000, quality: 0.85 });
            name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
          } catch {
            toast.error(t("photoUnreadable", { name: file.name }));
            continue;
          }
        }
        const form = new FormData();
        form.append("file", body, name);
        const next = await call(`${API}/pages`, { method: "POST", body: form });
        if (next === undefined) break;
        accept(next);
      }
    } finally {
      setUploading(null);
      setBusy(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const start = async () => {
    setBusy("start");
    const next = await call(`${API}/start`, { method: "POST" });
    if (next !== undefined) accept(next);
    setBusy(null);
  };

  const reset = async () => {
    setBusy("reset");
    const next = await call(API, { method: "DELETE" });
    if (next !== undefined) accept(null);
    setBusy(null);
  };

  const apply = async () => {
    const sections = (data?.preview ?? []).filter(isChecked).map((item) => item.key);
    if (sections.length === 0) return;
    setBusy("apply");
    const response = await fetch(`${API}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sections }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { import?: ImportData; created?: Record<string, number>; error?: string } | null;
    setBusy(null);
    if (!response?.ok || !body?.import) {
      toast.error(body?.error ?? t("failed"));
      return;
    }
    accept(body.import);
    toast.success(t("applied", { count: Object.keys(body.created ?? {}).length }));
    router.refresh();
    window.dispatchEvent(new Event("ppk:changed"));
  };

  const sectionName = (key: ScanSectionKey) => t(`sections.${key}`);
  const foundLabel = (item: ScanPreviewItem) => {
    if (isText(item.key)) return t("foundText", { count: item.chars });
    if (item.key === "norms") return t("foundNorms", { count: item.found });
    if (item.key === "team") return t("foundPeople", { count: item.found });
    return t("foundRows", { count: item.found });
  };
  const errorText = (code: string | null) => {
    const key: ErrorKey = (KNOWN_ERRORS as readonly string[]).includes(code ?? "") ? (code as ErrorKey) : "generic";
    return t(`errors.${key}`);
  };

  const pageCount = data?.pageCount ?? 0;
  const collecting = !data || data.status === "collecting";
  const isChecked = (item: ScanPreviewItem) =>
    item.found > 0 && (overrides.id === data?.id && item.key in overrides.values ? Boolean(overrides.values[item.key]) : item.checked);
  const toggle = (key: ScanSectionKey, value: boolean) =>
    setOverrides((prev) => ({ id: data?.id ?? "", values: { ...(prev.id === data?.id ? prev.values : {}), [key]: value } }));
  const anyChecked = (data?.preview ?? []).some(isChecked);
  const rowHint = status === "running" ? t("rowRunning") : status === "ready" ? t("rowReady") : null;

  return (
    <>
      <section data-ppk-scan-import className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[var(--app-veil)] px-4 py-2.5">
        <ScanText className="size-4 shrink-0 text-[#5566f6]" aria-hidden />
        <p className="min-w-[14rem] flex-1 text-[13.5px] leading-snug text-[#3c4053]">
          <span className="font-semibold text-[#0b1024]">{t("cardTitle")}</span>{" "}
          <span className="text-[#6f7282]">{rowHint ?? t("cardLead")}</span>
        </p>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            void refresh();
          }}
          className="inline-flex h-9 w-full shrink-0 items-center justify-center rounded-xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 sm:w-auto"
          data-scan-import-open
        >
          {status === "ready" ? t("openReady") : t("open")}
        </button>
      </section>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="flex max-h-[90vh] max-w-[640px] flex-col gap-0 overflow-hidden p-0" data-scan-import-dialog>
          <DialogHeader className="shrink-0 gap-0 px-5 pt-4 pb-1 pr-14 text-left">
            <DialogTitle className="text-[17px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("dialogTitle")}</DialogTitle>
            <p className="mt-0.5 text-[13px] text-[#6f7282]">{t("dialogLead")}</p>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
            {collecting ? (
              <div className="space-y-2" data-scan-import-step="files">
                <button
                  type="button"
                  disabled={busy !== null || pageCount >= SCAN_MAX_PAGES}
                  onClick={() => fileInput.current?.click()}
                  className="flex w-full flex-col items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-4 py-6 text-center transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-60"
                >
                  {uploading ? <Loader2 className="size-5 animate-spin text-[#5566f6]" aria-hidden /> : <FileUp className="size-5 text-[#5566f6]" aria-hidden />}
                  <span className="text-[14px] font-medium text-[#0b1024]">
                    {uploading ? t("uploading", { name: uploading }) : pageCount > 0 ? t("addFiles") : t("chooseFiles")}
                  </span>
                  <span className="text-[12.5px] text-[#6f7282]">{t("filesHint", { max: String(SCAN_MAX_PAGES) })}</span>
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  className="sr-only"
                  onChange={(event) => void upload(event.target.files)}
                  data-scan-import-input
                />
                {data && data.files.length > 0 ? (
                  <ul className="space-y-1 rounded-xl bg-[var(--app-veil)] px-3 py-2 text-[13px] text-[#3c4053]" data-scan-import-files>
                    {data.files.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate">{file.name}</span>
                        <span className="shrink-0 tabular-nums text-[#6f7282]">{t("pages", { count: file.pages })}</span>
                      </li>
                    ))}
                    <li className="pt-1 text-[12.5px] font-medium text-[#0b1024]">{t("pagesTotal", { count: String(pageCount), max: String(SCAN_MAX_PAGES) })}</li>
                  </ul>
                ) : null}
              </div>
            ) : null}

            {data?.status === "running" ? (
              <div className="space-y-2" data-scan-import-step="running">
                <div className="flex items-center gap-2 text-[14px] font-medium text-[#0b1024]">
                  <Loader2 className="size-4 animate-spin text-[#5566f6]" aria-hidden />
                  {t("progress", { done: String(data.pagesDone), total: String(data.pageCount) })}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--app-veil)]" role="progressbar" aria-valuemin={0} aria-valuemax={data.pageCount} aria-valuenow={data.pagesDone}>
                  <div
                    className="h-full rounded-full bg-[#5566f6] transition-[width] duration-300"
                    style={{ width: `${data.pageCount ? Math.round((data.pagesDone / data.pageCount) * 100) : 0}%` }}
                  />
                </div>
                <p className="text-[12.5px] text-[#6f7282]">{t("runningHint")}</p>
              </div>
            ) : null}

            {data?.status === "failed" ? (
              <div className="flex gap-2 rounded-xl bg-[#fff4f2] px-3 py-2.5 text-[13px] text-[#a13a32]" data-scan-import-step="failed">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p>{errorText(data.error)}</p>
              </div>
            ) : null}

            {data?.status === "ready" ? (
              <div className="space-y-2" data-scan-import-step="preview">
                {data.failedPages.length > 0 ? (
                  <div className="flex gap-2 rounded-xl bg-[#fff7e6] px-3 py-2 text-[12.5px] text-[#b45309]">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <p>{t("failedPages", { pages: data.failedPages.map((range) => (range.from === range.to ? `${range.from}` : `${range.from}–${range.to}`)).join(", ") })}</p>
                  </div>
                ) : null}
                {data.preview.length === 0 ? (
                  <p className="rounded-xl bg-[var(--app-veil)] px-3 py-2.5 text-[13px] text-[#3c4053]">{t("nothingFound")}</p>
                ) : (
                  <>
                    <p className="text-[12.5px] text-[#6f7282]">{t("previewLead")}</p>
                    <ul className="space-y-1.5">
                      {data.preview.map((item) => (
                        <li key={item.key} className="rounded-xl bg-[var(--app-veil)] px-3 py-2" data-scan-section={item.key}>
                          <label className="flex cursor-pointer items-start gap-2.5">
                            <Checkbox
                              className="mt-0.5"
                              checked={isChecked(item)}
                              disabled={item.found === 0}
                              onCheckedChange={(value) => toggle(item.key, value === true)}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-baseline gap-x-2">
                                <span className="text-[13.5px] font-semibold text-[#0b1024]">{sectionName(item.key)}</span>
                                <span className="text-[12.5px] text-[#6f7282]">{foundLabel(item)}</span>
                              </span>
                              {item.samples.length > 0 ? (
                                <span className="mt-0.5 line-clamp-2 block text-[12.5px] text-[#6f7282]">{item.samples.join(" · ")}</span>
                              ) : null}
                              {item.existing > 0 ? (
                                <span className="mt-0.5 block text-[12.5px] text-[#b45309]">{t("willReplace")}</span>
                              ) : null}
                              {item.unmatched.length > 0 ? (
                                <span className="mt-0.5 block text-[12.5px] text-[#b45309]">{t("unmatched", { names: item.unmatched.join(", ") })}</span>
                              ) : null}
                              {item.estimated > 0 ? (
                                <span className="mt-0.5 block text-[12.5px] text-[#b45309]">
                                  {item.key === "lab" ? t("estimatedLab", { count: item.estimated }) : t("estimatedRisk", { count: item.estimated })}
                                </span>
                              ) : null}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : null}

            {data?.status === "applied" ? (
              <p className="rounded-xl bg-[var(--app-veil)] px-3 py-2.5 text-[13.5px] text-[#0b1024]" data-scan-import-step="applied">
                {t("appliedLead", { count: data.applied?.sections.length ?? 0 })}
              </p>
            ) : null}
          </div>

          <DialogFooter className="shrink-0 flex-row flex-wrap justify-end gap-2 px-5 pt-2 pb-4">
            {data && data.status !== "applied" ? (
              <button type="button" onClick={reset} disabled={busy !== null} className={`${PPK_BUTTON_TEXT_DANGER_CLASS} me-auto`} data-scan-import-reset>
                {busy === "reset" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {data.status === "running" ? t("cancel") : t("restart")}
              </button>
            ) : null}
            {collecting ? (
              <button type="button" onClick={start} disabled={busy !== null || pageCount === 0} className={PPK_BUTTON_PRIMARY_CLASS} data-scan-import-start>
                {busy === "start" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {t("recognize")}
              </button>
            ) : null}
            {data?.status === "ready" ? (
              <button type="button" onClick={apply} disabled={busy !== null || !anyChecked} className={PPK_BUTTON_PRIMARY_CLASS} data-scan-import-apply>
                {busy === "apply" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {busy === "apply" ? t("filling") : t("fill")}
              </button>
            ) : null}
            {data?.status === "applied" ? (
              <>
                <button type="button" onClick={reset} disabled={busy !== null} className={PPK_BUTTON_OUTLINE_CLASS}>
                  {t("another")}
                </button>
                <button type="button" onClick={() => setOpen(false)} className={PPK_BUTTON_PRIMARY_CLASS}>
                  {t("close")}
                </button>
              </>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
