"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, Loader2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * «Из Google Таблицы» (2026-12-15): ссылка на открытую таблицу → файл .xlsx
 * для того же окна загрузки, что и «Выбрать файл». Скачивает сервер
 * (`/api/import/google-sheet`), браузер получает готовый файл.
 */
export function GoogleSheetButton({
  onFile,
  disabled,
  className,
}: {
  onFile: (file: File) => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useTranslations("common.googleSheetImport");
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!url.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/import/google-sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { errorCode?: string } | null;
        const code = data?.errorCode;
        setError(code === "badUrl" || code === "notPublic" || code === "tooLarge" ? t(`errors.${code}`) : t("errors.unavailable"));
        return;
      }
      const blob = await response.blob();
      setOpen(false);
      setUrl("");
      onFile(new File([blob], "google-sheet.xlsx", { type: blob.type }));
    } catch {
      setError(t("errors.unavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className={className} data-google-sheet-import>
        <Link2 className="size-4 text-[#5566f6]" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => (value ? setOpen(true) : !busy && setOpen(false))}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("hint")}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void load();
            }}
          >
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              inputMode="url"
              autoFocus
              className="h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[14px] text-[#0b1024] outline-none focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
            />
            {error ? <p className="text-[13px] text-[#a13a32]">{error}</p> : null}
            <button
              type="submit"
              disabled={busy || !url.trim()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
              {busy ? t("loading") : t("open")}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
