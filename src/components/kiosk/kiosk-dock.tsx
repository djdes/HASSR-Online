"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { House, QrCode, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** Куда ведёт кнопка: адрес (`native` — обычная ссылка, со страниц вне приложения) или действие на месте. */
export type KioskDockAction = { href: string; native?: boolean } | { onClick: () => void };

/**
 * Плавающая панель внизу всех экранов общего планшета (владелец, 2026-12-15):
 * «Домой» — в начало приложения откуда угодно (после QR-наклейки, проверки,
 * настроек), «Проверка» — «Пришла проверка», «Сканировать QR» — сканер.
 * Крупные значки с подписями, одна тёмная капсула, как шапка; «Сканировать
 * QR» — синей заливкой, как его плитка на главной.
 *
 * Только классы Tailwind: панель стоит и в оболочке приложения, и на
 * страницах наклеек, и на экране без связи.
 *
 * Слой `z-30` — ниже всплывающих окон страниц (листы задачи `z-40`, окна
 * и сканер `z-50` и выше): открытое окно закрывает панель, а не она — его
 * кнопки «Подтвердить» / «Назад».
 */
export function KioskDock({
  home,
  inspection,
  scan,
  active = null,
}: {
  home: KioskDockAction;
  inspection: KioskDockAction;
  scan: KioskDockAction;
  /** Экран, на котором планшет сейчас: его кнопка подсвечена. */
  active?: "home" | "inspection" | null;
}) {
  const t = useTranslations("navigation.kiosk.dock");
  return (
    <nav
      aria-label={t("label")}
      data-kiosk-dock
      data-testid="kiosk-dock"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3"
      style={{ paddingBottom: "max(12px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))" }}
    >
      <div className="pointer-events-auto flex max-w-full gap-1.5 rounded-[30px] bg-[#0b1024] p-2 shadow-[0_18px_44px_-14px_rgba(11,16,36,0.65)] sm:gap-2 sm:p-2.5">
        <DockButton action={home} icon={House} label={t("home")} active={active === "home"} testId="kiosk-dock-home" />
        <DockButton action={inspection} icon={ShieldCheck} label={t("inspection")} active={active === "inspection"} testId="kiosk-dock-inspection" />
        <DockButton action={scan} icon={QrCode} label={t("scan")} primary testId="kiosk-dock-scan" />
      </div>
    </nav>
  );
}

function DockButton({
  action,
  icon: Icon,
  label,
  active = false,
  primary = false,
  testId,
}: {
  action: KioskDockAction;
  icon: LucideIcon;
  label: string;
  active?: boolean;
  primary?: boolean;
  testId: string;
}) {
  const className = `mini-press flex min-h-[68px] min-w-[92px] flex-col items-center justify-center gap-1 rounded-[22px] px-3 text-white outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:min-h-[76px] sm:min-w-[136px] sm:px-5 ${
    primary ? "bg-[#5566f6]" : active ? "bg-white/15" : "active:bg-white/10"
  }`;
  const body = (
    <>
      <Icon className="size-7 sm:size-8" strokeWidth={2} aria-hidden />
      <span className="whitespace-nowrap text-[14px] font-semibold leading-tight sm:text-[17px]">{label}</span>
    </>
  );
  if ("onClick" in action) {
    return (
      <button type="button" onClick={action.onClick} className={className} data-testid={testId} aria-current={active ? "page" : undefined}>
        {body}
      </button>
    );
  }
  if (action.native) {
    return (
      <a href={action.href} className={className} data-testid={testId} aria-current={active ? "page" : undefined}>
        {body}
      </a>
    );
  }
  return (
    <Link href={action.href} className={className} data-testid={testId} aria-current={active ? "page" : undefined}>
      {body}
    </Link>
  );
}
