"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";

import { BrandLogo } from "@/components/brand/logo";
import { KIOSK_HOME_HREF } from "@/lib/kiosk-links";

/**
 * Знак слева в шапке общего планшета — начертание «сетап», как в шапке
 * сайта, белым по тёмной шапке. Ссылка на главный экран планшета; на экране
 * без связи — кнопка (`onClick`), он сам себе главный.
 *
 * Владелец, 2026-12-17: «логотип крупнее в 3 раза, иконку убрать» — плитки-
 * иконки приложения больше нет, начертание 84 px с 1024 px ширины (было 28),
 * 64 px на планшете поуже и 52 px на телефоне (там раньше была одна плитка).
 * `!` не нужен: высоту задаёт переменная `--logo-h`, её и меняем.
 */
export function KioskBrand({ href = KIOSK_HOME_HREF, onClick }: { href?: string; onClick?: () => void }) {
  const t = useTranslations("navigation.kiosk");
  const className =
    "inline-flex shrink-0 items-center rounded-2xl py-1 text-white outline-none focus-visible:ring-2 focus-visible:ring-white/50";
  const body = (
    <BrandLogo height={52} title="" className="[--logo-h:52px] min-[600px]:[--logo-h:64px] min-[1024px]:[--logo-h:84px]" />
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className} aria-label={t("brand")} data-testid="kiosk-brand">
        {body}
      </button>
    );
  }
  return (
    <Link href={href} className={`${className} mini-press`} aria-label={t("brand")} data-testid="kiosk-brand">
      {body}
    </Link>
  );
}

/**
 * «Назад» слева от знака (владелец, 2026-12-17: «кнопка назад у логотипа не
 * всегда появляется») — на всех экранах планшета, кроме главного. Назад по
 * истории; пришли сразу сюда (истории нет) — на главный экран планшета.
 * На экране без связи переходы свои — там `onClick`.
 */
export function KioskBackButton({ onClick, fallbackHref = KIOSK_HOME_HREF }: { onClick?: () => void; fallbackHref?: string }) {
  const t = useTranslations("common");
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        if (onClick) {
          onClick();
          return;
        }
        if (window.history.length > 1) router.back();
        else router.push(fallbackHref);
      }}
      aria-label={t("back")}
      className="mini-press -ml-1.5 inline-flex size-12 shrink-0 items-center justify-center rounded-2xl text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50 active:bg-white/15 min-[600px]:size-14"
      data-testid="kiosk-back"
    >
      <ArrowLeft className="size-7 min-[600px]:size-8" strokeWidth={2.2} aria-hidden />
    </button>
  );
}
