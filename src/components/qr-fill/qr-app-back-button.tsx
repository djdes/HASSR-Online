"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * «Назад» слева в шапке QR-страницы — только в приложении WeSetup
 * (владелец, 2026-12-17: «кнопка назад у логотипа не всегда появляется»).
 * В браузере и Telegram её нет: там свои «назад». Видимость — стилем по
 * атрибуту `data-wesetup-app` на <html> (его ставит корневой layout по
 * User-Agent), поэтому кнопка есть с первого кадра, без мигания.
 *
 * Назад по истории приложения; если страницу открыли сразу (ссылка, push) —
 * на главную приложения.
 */
export function QrAppBackButton() {
  const t = useTranslations("sharedUi.qrPage");
  return (
    <a
      href="/mini"
      onClick={(event) => {
        if (window.history.length <= 1) return;
        event.preventDefault();
        window.history.back();
      }}
      aria-label={t("back")}
      title={t("back")}
      data-testid="qr-back"
      className="-ml-1.5 hidden size-11 shrink-0 items-center justify-center rounded-[14px] bg-white/10 text-white outline-none active:bg-white/20 focus-visible:ring-[3px] focus-visible:ring-white/45 [[data-wesetup-app]_&]:flex"
    >
      <ArrowLeft className="size-[26px]" strokeWidth={2.2} aria-hidden />
    </a>
  );
}
