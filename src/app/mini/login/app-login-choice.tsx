"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { ArrowLeft, Mail, Monitor, QrCode } from "lucide-react";

import { parseTabletQrTarget } from "@/lib/tablet-qr";
import { QrCameraSheet } from "../_components/qr-camera-sheet";

/**
 * Первый экран приложения без входа (2026-12-15, владелец): два входа на
 * выбор. «По почте или телефону» — та же форма, что была. «Быстрый вход по
 * QR» — планшет сканирует QR привязки с монитора («Настройки → Общий
 * планшет» на сайте) и становится общим планшетом кухни без чьего-либо
 * входа. Рядом — где этот QR взять.
 */
export function AppLoginChoice({ children }: { children: ReactNode }) {
  const t = useTranslations("miniLogin.choice");
  const [view, setView] = useState<"choose" | "email">("choose");
  const [scanning, setScanning] = useState(false);
  const [wrongQr, setWrongQr] = useState(false);
  const timer = useRef<number | null>(null);

  function onResult(text: string): boolean {
    const target = parseTabletQrTarget(text, window.location.origin);
    if (target?.startsWith("/api/kiosk/claim/")) {
      window.location.assign(target);
      return true;
    }
    setWrongQr(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setWrongQr(false), 3000);
    return false;
  }

  if (view === "email") {
    return (
      <div>
        <button
          type="button"
          onClick={() => setView("choose")}
          className="mini-press mb-3 inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-[15px] font-medium"
          style={{ color: "var(--mini-text-muted)" }}
          data-testid="mini-login-back"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t("back")}
        </button>
        {children}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="mini-login-choice">
      <button
        type="button"
        onClick={() => setView("email")}
        className="mini-card mini-press flex w-full items-center gap-4 px-5 py-5 text-left"
        data-testid="mini-login-email"
      >
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[#5566f6] text-white">
          <Mail className="size-7" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block text-[20px] font-semibold" style={{ color: "var(--mini-text)" }}>{t("email")}</span>
          <span className="mt-0.5 block text-[15px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>{t("emailHint")}</span>
        </span>
      </button>

      <div className="mini-card px-5 py-5">
        <button
          type="button"
          onClick={() => {
            setWrongQr(false);
            setScanning(true);
          }}
          className="mini-press flex w-full items-center gap-4 text-left"
          data-testid="mini-login-qr"
        >
          <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[#1f9d55] text-white">
            <QrCode className="size-7" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-[20px] font-semibold" style={{ color: "var(--mini-text)" }}>{t("qr")}</span>
            <span className="mt-0.5 block text-[15px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>{t("qrHint")}</span>
          </span>
        </button>
        {/* Где взять QR — прямо под кнопкой, без отдельного экрана. */}
        <div className="mt-4 rounded-2xl px-4 py-3" style={{ background: "var(--mini-surface-2, rgba(255,255,255,0.06))" }} data-testid="mini-login-qr-help">
          <div className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: "var(--mini-text)" }}>
            <Monitor className="size-4" aria-hidden /> {t("whereTitle")}
          </div>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>
            <li>{t("where1")}</li>
            <li>{t("where2")}</li>
            <li>{t("where3")}</li>
          </ol>
        </div>
      </div>

      <QrCameraSheet open={scanning} onClose={() => setScanning(false)} onResult={onResult} />
      {scanning && wrongQr
        ? createPortal(
            <div
              role="alert"
              className="fixed inset-x-4 bottom-[max(1.5rem,var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] z-[110] mx-auto max-w-[420px] rounded-2xl bg-[#fff4f2] px-4 py-3 text-center text-[16px] font-medium text-[#a13a32] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]"
            >
              {t("wrongQr")}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
