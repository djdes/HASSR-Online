"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { BrandLogo, BrandMark } from "@/components/brand/logo";

/**
 * Знак слева в шапке общего планшета (владелец, 2026-12-15: «СЕТАП в стиле
 * сайта, по нажатию — на главную»): плитка-знак приложения и начертание
 * «сетап», как в шапке сайта, белым по тёмной шапке. Ссылка на главный экран
 * планшета; на экране без связи — кнопка (`onClick`), он сам себе главный.
 * На телефоне (уже 480px) — только плитка-знак: иначе состоянию справа не
 * хватает места и «Готова к работе» обрезается. `!` — у начертания свой
 * `display: block` в атрибуте style.
 */
export function KioskBrand({ href = "/mini/kiosk", onClick }: { href?: string; onClick?: () => void }) {
  const t = useTranslations("navigation.kiosk");
  const className =
    "inline-flex shrink-0 items-center gap-2.5 rounded-2xl py-1.5 pr-2 text-white outline-none focus-visible:ring-2 focus-visible:ring-white/50 sm:gap-3";
  const body = (
    <>
      <BrandMark size={48} title="" className="shrink-0 rounded-[13px]" />
      <BrandLogo height={24} title="" className="[--logo-h:20px] max-[479px]:!hidden sm:[--logo-h:28px]" />
    </>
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
