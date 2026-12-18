"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { ArrowLeft, BookOpen, Mail, Printer, QrCode, Smartphone } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { useKioskHelper } from "@/components/kiosk/kiosk-helper";
import { parseTabletQrTarget } from "@/lib/tablet-qr";
import { TABLET_SETUP_SKIP_KEY, tabletAutoBind } from "@/lib/tablet-auto-bind";
import { QrCameraSheet } from "../_components/qr-camera-sheet";
import { MiniLoginForm } from "./login-form";

type LoginFormProps = {
  next?: string;
  initialPhone?: string;
  linkTelegramDefault?: boolean;
};

/**
 * Вход без авторизации (владелец, 2026-12-17: «верни крупно, просто, без
 * лишнего текста блок вход по почте и/или QR, на выбор, с автопривязкой
 * общего планшета к объекту при вводе почты; Помощник СЕТАП без авторизации
 * снизу отдельно и инструкции»).
 *
 * Две крупные кнопки: «Войти по почте» — форма входа (вкладка почты), после
 * входа на планшете руководитель выбирает объект, и планшет привязывается
 * сам (`tablet-auto-bind.ts`); «Войти по QR» — камера, QR привязки с
 * монитора («Настройки → Общий планшет»). Ниже, отдельно и мельче, —
 * «Помощник СЕТАП» (печать этикеток работает без входа) и «Инструкции».
 *
 * Один блок на двух экранах: первый экран приложения (`/mini/login`) и экран
 * общего планшета, у которого нет привязки (`/mini/kiosk`). На экране
 * планшета камера — сканер планшета (`onScanQr`): он понимает и QR привязки,
 * и QR журналов.
 */
export function AppLoginChoice({
  context,
  hadDevice = false,
  form = {},
  onScanQr,
}: {
  context: "login" | "kiosk";
  /** Экран планшета: на устройстве кука общего планшета — оно уже было планшетом. */
  hadDevice?: boolean;
  form?: LoginFormProps;
  /** Своя камера (экран планшета); без неё — камера для QR привязки. */
  onScanQr?: () => void;
}) {
  const t = useTranslations("miniLogin.choice");
  const tPage = useTranslations("miniLogin.page");
  const [view, setView] = useState<"choose" | "email">("choose");
  const [autoTablet, setAutoTablet] = useState(context === "kiosk" && hadDevice);
  const [scanning, setScanning] = useState(false);
  const [wrongQr, setWrongQr] = useState(false);
  const [help, setHelp] = useState(false);
  const timer = useRef<number | null>(null);
  const helper = useKioskHelper();

  function openEmail() {
    // Планшет или телефон — видно только здесь: размер экрана и ответ
    // «это мой телефон» живут на устройстве.
    let skipped = false;
    try {
      skipped = window.localStorage.getItem(TABLET_SETUP_SKIP_KEY) === "1";
    } catch {
      skipped = false;
    }
    setAutoTablet(
      tabletAutoBind({
        context,
        hadDevice,
        minScreenSide: Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0),
        skipped,
      }),
    );
    setView("email");
    window.scrollTo({ top: 0 });
  }

  function openQr() {
    if (onScanQr) {
      onScanQr();
      return;
    }
    setWrongQr(false);
    setScanning(true);
  }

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
      <div className="mx-auto w-full max-w-[460px]" data-testid="mini-login-email-view">
        <button
          type="button"
          onClick={() => setView("choose")}
          className="mini-press mb-3 inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-[15px] font-medium"
          style={{ color: "var(--mini-text-muted)" }}
          data-testid="mini-login-back"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t("back")}
        </button>
        <div className="mini-card p-5">
          <h1 className="mini-h1">{tPage("title")}</h1>
          <MiniLoginForm
            next={form.next}
            initialPhone={form.initialPhone}
            linkTelegramDefault={form.linkTelegramDefault}
            tabletSetup
            autoTablet={autoTablet}
            initialMode="email"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col" data-testid="mini-login-choice" data-context={context}>
      <div className="flex flex-col gap-3 sm:gap-4">
        <button
          type="button"
          onClick={openEmail}
          className="mini-press flex !min-h-[96px] w-full items-center gap-3 sm:gap-5 rounded-[28px] bg-[#5566f6] px-4 text-left text-white outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:!min-h-[128px] sm:px-8"
          data-testid="mini-login-email"
        >
          <span className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-white/15 sm:size-16">
            <Mail className="size-8 sm:size-9" strokeWidth={1.9} aria-hidden />
          </span>
          <span className="min-w-0 text-[clamp(20px,6vw,24px)] [overflow-wrap:anywhere] font-bold leading-tight tracking-[-0.01em] sm:text-[28px]">{t("email")}</span>
        </button>
        <button
          type="button"
          onClick={openQr}
          className="mini-press flex !min-h-[96px] w-full items-center gap-3 sm:gap-5 rounded-[28px] bg-[var(--mini-surface-1,#ffffff)] px-4 text-left text-[var(--mini-text,#0b1024)] outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:!min-h-[128px] sm:px-8"
          data-testid="mini-login-qr"
        >
          <span className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[var(--mini-surface-2,#f5f6ff)] text-[var(--mini-accent,#5566f6)] sm:size-16">
            <QrCode className="size-8 sm:size-9" strokeWidth={1.9} aria-hidden />
          </span>
          <span className="min-w-0 text-[clamp(20px,6vw,24px)] [overflow-wrap:anywhere] font-bold leading-tight tracking-[-0.01em] sm:text-[28px]">{t("qr")}</span>
        </button>
      </div>

      {/* Отдельно и мельче: печать этикеток работает без входа; инструкции — шаги входа. */}
      <div className="mt-5 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 sm:mt-10" data-testid="mini-login-extras">
        <SmallAction icon={Printer} title={t("helper")} hint={t("helperHint")} onClick={helper.open} testId="login-helper" />
        <SmallAction icon={BookOpen} title={t("instructions")} hint={t("instructionsHint")} onClick={() => setHelp(true)} testId="login-instructions" />
      </div>

      {helper.sheet}
      <LoginHelpSheet open={help} onClose={() => setHelp(false)} />
      <QrCameraSheet open={scanning} onClose={() => setScanning(false)} onResult={onResult} wrongMessage={t("wrongQr")} />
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

/**
 * Небольшая спокойная кнопка под входом: значок, название и пара слов. На
 * телефоне кнопка в полэкрана — значок над названием, слова не рвутся.
 *
 * Высоты с `!`: в оболочке у кнопок есть пол 48 px по id (`#mini-root main
 * button`, mini-theme.css) — без `!` он перебивает `min-h-*`. Сетка в две
 * колонки — с `no-mobile-shrink`: иначе на телефоне до 389 px её сжимает в
 * одну колонку правило кабинета (globals.css).
 */
function SmallAction({
  icon: Icon,
  title,
  hint,
  onClick,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mini-press flex !min-h-[76px] w-full flex-col items-start justify-center gap-1.5 rounded-[22px] bg-[var(--mini-surface-1,#ffffff)] px-4 py-3 text-left outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 max-[399px]:flex-row max-[399px]:items-center max-[399px]:justify-start max-[399px]:gap-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
      data-testid={testId}
    >
      <Icon className="size-6 shrink-0 text-[var(--mini-accent,#5566f6)]" strokeWidth={1.9} aria-hidden />
      <span className="min-w-0">
        <span className="block text-[16px] font-semibold leading-snug text-[var(--mini-text,#0b1024)] [overflow-wrap:break-word] sm:text-[17px]">{title}</span>
        <span className="block text-[13.5px] leading-snug text-[var(--mini-text-muted,#6f7282)] sm:text-[14px]">{hint}</span>
      </span>
    </button>
  );
}

const HELP_STEPS: ReadonlyArray<{ key: "email" | "qr" | "phone" | "helper"; icon: LucideIcon }> = [
  { key: "email", icon: Mail },
  { key: "qr", icon: QrCode },
  { key: "phone", icon: Smartphone },
  { key: "helper", icon: Printer },
];

/** «Инструкции»: как войти по почте или QR, вход сотрудников по телефону и печать этикеток. */
function LoginHelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("miniLogin.choice.help");
  return (
    <BottomSheet open={open} onClose={onClose} title={t("title")} subtitle={t("subtitle")}>
      <ol className="space-y-2.5 pb-2" data-testid="login-help">
        {HELP_STEPS.map((step, index) => {
          const Icon = step.icon;
          return (
            <li key={step.key} className="flex items-start gap-4 rounded-2xl bg-[var(--app-veil,#f3f4fa)] p-4">
              <span className="relative flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#5566f6] text-white">
                <Icon className="size-6" aria-hidden />
                <span className="absolute -left-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full bg-[var(--app-text,#0b1024)] text-[12px] font-bold text-[var(--app-surface,#ffffff)]">
                  {index + 1}
                </span>
              </span>
              <span className="min-w-0">
                <span className="block text-[17px] font-semibold leading-snug text-[var(--app-text,#0b1024)]">{t(`steps.${step.key}.title`)}</span>
                <span className="mt-1 block text-[15px] leading-relaxed text-[var(--app-text-muted,#6f7282)]">{t(`steps.${step.key}.text`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        onClick={onClose}
        className="mt-2 inline-flex min-h-14 w-full items-center justify-center rounded-[14px] bg-[#5566f6] px-4 text-[17px] font-semibold text-white"
      >
        {t("ok")}
      </button>
    </BottomSheet>
  );
}
