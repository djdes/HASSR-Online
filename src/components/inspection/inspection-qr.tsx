"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ExternalLink, Loader2, Mail, MapPin, Maximize2, Printer, RefreshCw, X } from "lucide-react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const PRIMARY =
  "inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60";
const OUTLINE =
  "inline-flex h-11 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/** Ready inspector QR: fullscreen display, authenticated A4 printing and explicit email sharing. */
export function InspectionQr({
  qr,
  organizationName,
  scopeLabel = null,
  pointName = null,
  canReset = false,
}: {
  /** `url` — та же ссылка, что в QR: открыть с компьютера без сканирования. */
  qr: { id: string; svg: string; url?: string } | null;
  organizationName: string;
  scopeLabel?: string | null;
  pointName?: string | null;
  /** Руководитель: «Пересоздать QR» — отозвать все ссылки проверяющих объекта и выпустить новый. */
  canReset?: boolean;
}) {
  const t = useTranslations("inspectionDay");
  const [fullscreen, setFullscreen] = useState(false);
  const [sending, setSending] = useState(false);
  const [email, setEmail] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const router = useRouter();

  async function resetQr() {
    setResetting(true);
    try {
      const response = await fetch("/api/settings/inspector-tokens/reset", { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as { revoked?: number; error?: string };
      if (!response.ok) throw new Error(data.error ?? t("resetFailed"));
      toast.success(t("resetDone", { count: String(data.revoked ?? 0) }));
      setConfirmReset(false);
      // QR и его адрес рисует сервер — перечитываем страницу.
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("resetFailed"));
    } finally {
      setResetting(false);
    }
  }

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  async function sendEmail(event: React.FormEvent) {
    event.preventDefault();
    if (!qr || sending) return;
    setSending(true);
    try {
      const response = await fetch("/api/settings/inspector-tokens/email", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenId: qr.id, to: email.trim() }),
      });
      if (!response.ok) throw new Error(t(response.status === 429 ? "emailRateLimited" : "emailFailed"));
      toast.success(t("emailSent"));
      setEmail("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("emailFailed"));
    } finally { setSending(false); }
  }

  const scope = scopeLabel ? (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[#f5f6ff] px-3 py-1 text-[12.5px] font-medium text-[#3848c7] [overflow-wrap:anywhere]"
      data-qr-scope
    >
      <MapPin className="size-3.5 shrink-0" aria-hidden />
      {scopeLabel}
    </span>
  ) : null;

  if (!qr) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] p-5">
        {scope}
        <div className="text-[14px] text-[#6f7282]">{t("qrUnavailable")}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
      <button
        type="button"
        onClick={() => setFullscreen(true)}
        aria-label={t("fullscreen")}
        className="mx-auto w-[220px] shrink-0 rounded-2xl border border-[#dcdfed] bg-white p-3 transition-shadow duration-150 hover:shadow-[0_16px_40px_-24px_rgba(85,102,246,0.35)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 sm:mx-0 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
        data-inspection-qr
        // SVG строит сервер (qrcode) из нашего же адреса — не пользовательский ввод.
        dangerouslySetInnerHTML={{ __html: qr.svg }}
      />
      <div className="flex flex-wrap gap-2 sm:flex-col sm:items-start">
        {scope}
        <button type="button" onClick={() => setFullscreen(true)} className={PRIMARY}>
          <Maximize2 className="size-4" />
          {t("fullscreen")}
        </button>
        {qr.url ? (
          // Проверить ссылку с компьютера, не сканируя QR телефоном.
          <a href={qr.url} target="_blank" rel="noopener noreferrer" className={OUTLINE} data-inspection-open-link>
            <ExternalLink className="size-4 text-[#5566f6]" />
            {t("openLink")}
          </a>
        ) : null}
        <a href={`/inspector-sheet/${qr.id}`} className={OUTLINE}>
          <Printer className="size-4 text-[#5566f6]" />
          {t("print")}
        </a>
        {canReset ? (
          <button type="button" onClick={() => setConfirmReset(true)} disabled={resetting} className={`${OUTLINE} disabled:opacity-60`} data-inspection-reset>
            {resetting ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4 text-[#a13a32]" />}
            {t("reset")}
          </button>
        ) : null}
        <form onSubmit={sendEmail} className="flex w-full flex-wrap items-end gap-2">
          <label className="grid flex-1 gap-1 text-[13px] text-[#6f7282]">
            {t("emailLabel")}
            <input type="email" required maxLength={254} autoComplete="email" value={email}
              onChange={(event) => setEmail(event.target.value)} disabled={sending}
              className="h-11 min-w-0 rounded-xl border border-[#dcdfed] bg-white px-3 text-[16px] text-[#0b1024]" />
          </label>
          <button type="submit" disabled={sending || !email.trim()} className={`${OUTLINE} disabled:opacity-60`}>
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4 text-[#5566f6]" />}
            {t("sendEmail")}
          </button>
        </form>
      </div>

      {confirmReset ? (
        <ConfirmDialog
          open
          onClose={() => setConfirmReset(false)}
          onConfirm={resetQr}
          title={t("resetTitle")}
          description={t("resetDescription")}
          bullets={[
            { label: t("resetBullet1"), tone: "warn" },
            { label: t("resetBullet2"), tone: "warn" },
            { label: t("resetBullet3") },
          ]}
          confirmLabel={t("resetConfirm")}
          variant="danger"
        />
      ) : null}

      {fullscreen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("qrTitle")}
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-6 p-6"
          // Белый всегда, и в тёмной теме: камера проверяющего должна прочитать код.
          style={{ background: "#ffffff" }}
          onClick={() => setFullscreen(false)}
        >
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            aria-label={t("close")}
            className="absolute right-4 top-4 inline-flex size-12 items-center justify-center rounded-full border border-[#ececf4] bg-white text-[#3c4053] transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            <X className="size-5" />
          </button>
          <div
            className="w-[min(80vmin,560px)] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
            dangerouslySetInnerHTML={{ __html: qr.svg }}
          />
          <div className="max-w-[560px] text-center text-[20px] font-semibold tracking-[-0.01em]" style={{ color: "#0b1024" }}>
            {organizationName}
            {pointName ? (
              <span className="mt-1 block text-[16px] font-medium" style={{ color: "#3c4053" }} data-qr-point>
                {pointName}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
