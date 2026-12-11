"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Download, Loader2, Printer } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { escapeHtml } from "@/lib/html-escape";
import { getNativeBridge, PRINT_WINDOW_PAGE_CSS, printHtml } from "@/lib/native-bridge";
import { OWN_BUTTON_PRIMARY, OWN_BUTTON_SOFT } from "./own-journal-entry";

type Code = { url: string; png: string };
/** Объект QR (`qrObject` в `qr-object-name.ts`): точки журнала или все объекты. */
type QrObject = { kind: "named"; names: string[] } | { kind: "all" } | null;
type Codes = { site: Code; telegram: Code | null; organizationName?: string | null; object?: QrObject };
type Tab = "site" | "telegram";

/**
 * Окно «QR-код» своего журнала (2026-12-08): код ведёт на страницу журнала с
 * окном записи; когда настроен бот — второй код «В Telegram». Код можно скачать
 * картинкой, напечатать листком (название, организация и объект, код, одна
 * строка подсказки) и скопировать ссылку. Коды приходят с сервера при первом
 * открытии окна.
 */
export function OwnJournalQrDialog({
  journalId,
  title,
  open,
  onOpenChange,
  onLocked,
}: {
  journalId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Возможность тарифа закрыта: окно закрывается, страница показывает окно тарифа. */
  onLocked: () => void;
}) {
  const t = useTranslations("ownJournals.qr");
  const locale = useLocale();
  const [codes, setCodes] = useState<Codes | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>("site");

  useEffect(() => {
    if (!open || codes) return;
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/journals/own/${journalId}/qr`);
        if (!alive) return;
        if (response.status === 402) {
          onLocked();
          return;
        }
        if (!response.ok) throw new Error("qr");
        const body = (await response.json()) as Codes;
        if (alive) setCodes(body);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onLocked меняется каждый рендер, запрос — один на открытие
  }, [open, codes, journalId, attempt]);

  const code = codes ? (tab === "telegram" && codes.telegram ? codes.telegram : codes.site) : null;
  const shown: Tab = codes?.telegram && tab === "telegram" ? "telegram" : "site";

  function copy() {
    if (!code) return;
    navigator.clipboard
      .writeText(code.url)
      .then(() => toast.success(t("copied")))
      .catch(() => toast.error(t("copyFailed")));
  }

  // Объект на листке (2026-12-11, «где QR — название объекта»).
  const objectLine = !codes?.object
    ? null
    : codes.object.kind === "all"
      ? t("allObjects")
      : codes.object.names.length > 1
        ? t("objects", { names: codes.object.names.join(", ") })
        : t("object", { name: codes.object.names[0] });

  function print() {
    if (!code) return;
    const place = [codes?.organizationName, objectLine]
      .filter((line): line is string => Boolean(line))
      .map((line) => `<div>${escapeHtml(line)}</div>`)
      .join("");
    const html = `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PRINT_WINDOW_PAGE_CSS}
      body { font-family: -apple-system, system-ui, "Segoe UI", sans-serif; margin: 0; padding: 48px 40px; text-align: center; color: #000; }
      h1 { font-size: 28px; line-height: 1.25; margin: 0 0 28px; overflow-wrap: anywhere; }
      .place { font-size: 18px; line-height: 1.4; margin: -16px 0 28px; overflow-wrap: anywhere; }
      .place div + div { font-weight: 600; }
      img { width: 360px; height: auto; display: block; margin: 0 auto 28px; }
      p { font-size: 18px; line-height: 1.4; margin: 0; }
    </style></head><body><h1>${escapeHtml(title)}</h1>${place ? `<div class="place">${place}</div>` : ""}<img src="${code.png}" alt=""><p>${escapeHtml(t(shown === "telegram" ? "posterTelegram" : "poster"))}</p></body></html>`;
    // В приложении новых окон нет — листок печатает системная печать.
    if (getNativeBridge()) {
      void printHtml(html);
      return;
    }
    const sheet = window.open("", "_blank", "width=720,height=900");
    if (!sheet) {
      toast.error(t("allowPopups"));
      return;
    }
    sheet.document.write(html);
    sheet.document.close();
    sheet.focus();
    setTimeout(() => sheet.print(), 250);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" data-own-journal-qr-dialog>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t(shown === "telegram" ? "telegramHint" : "hint")}</DialogDescription>
        </DialogHeader>
        {codes?.telegram ? (
          <div role="tablist" aria-label={t("tabs")} className={`${SEGMENT_TRACK_CLASS} mx-auto w-fit`}>
            {(["site", "telegram"] as const).map((key) => (
              <button key={key} type="button" role="tab" aria-selected={shown === key} onClick={() => setTab(key)} className={segmentClass(shown === key)} data-own-journal-qr-tab={key}>
                {t(key === "site" ? "tabSite" : "tabTelegram")}
              </button>
            ))}
          </div>
        ) : null}
        {code ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- картинка из data URL, оптимизировать нечего */}
            <img src={code.png} alt={t("alt", { title })} className="mx-auto block h-auto w-[240px] max-w-full rounded-xl" data-own-journal-qr-code={shown} />
            {objectLine ? (
              <p className="text-center text-[13px] font-medium text-[#3c4053] [overflow-wrap:anywhere]" data-own-journal-qr-object>
                {objectLine}
              </p>
            ) : null}
            <div className="flex min-w-0 items-center gap-1 rounded-2xl bg-[var(--app-veil)] py-1 pl-3.5 pr-1">
              <p className="min-w-0 flex-1 truncate text-[12.5px] text-[#6f7282]" title={code.url} data-own-journal-qr-link>
                {code.url}
              </p>
              <button
                type="button"
                onClick={copy}
                aria-label={t("copy")}
                title={t("copy")}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl text-[#5566f6] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                data-own-journal-qr-copy
              >
                <Copy className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={print} className={OWN_BUTTON_PRIMARY} data-own-journal-qr-print>
                <Printer className="size-4" aria-hidden />
                {t("print")}
              </button>
              <a href={code.png} download={`qr-${shown}-${journalId}.png`} className={OWN_BUTTON_SOFT} data-own-journal-qr-download>
                <Download className="size-4 text-[#5566f6]" aria-hidden />
                {t("download")}
              </a>
            </div>
          </>
        ) : failed ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center text-[14px] text-[#3c4053]">
            <span>{t("loadFailed")}</span>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((count) => count + 1);
              }}
              className={OWN_BUTTON_SOFT}
            >
              {t("retry")}
            </button>
          </div>
        ) : (
          <div className="flex h-[240px] items-center justify-center" aria-busy="true">
            <Loader2 className="size-6 animate-spin text-[#5566f6]" aria-hidden />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
