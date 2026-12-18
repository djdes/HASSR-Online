"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { House, QrCode, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { KIOSK_DOCK_ID } from "@/lib/kiosk-links";

/** Куда ведёт кнопка: адрес (`native` — обычная ссылка, со страниц вне приложения) или действие на месте. */
export type KioskDockAction = { href: string; native?: boolean } | { onClick: () => void };

/**
 * Плавающая панель внизу всех экранов общего планшета: «Домой» — в начало
 * приложения откуда угодно, «Сканировать QR» — сканер, «Проверка» — «Пришла
 * проверка».
 *
 * Вид (владелец, 2026-12-17: «синий справа, активный серый, чёрный по центру —
 * странно, должно быть модно и красиво»): светлая парящая капсула с мягкой
 * нейтральной тенью (в тёмной теме — приподнятая тёмная), «Сканировать QR» —
 * в центре и единственная с синей заливкой, обычные кнопки — серые, экран, на
 * котором планшет сейчас, — цветом акцента на светлой подложке.
 *
 * Только классы Tailwind и токены оболочки с запасными светлыми значениями:
 * панель стоит и в оболочке приложения, и на страницах наклеек, и на экране
 * без связи (там токенов нет — страницы светлые).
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
      id={KIOSK_DOCK_ID}
      aria-label={t("label")}
      data-kiosk-dock
      data-testid="kiosk-dock"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3"
      style={{ paddingBottom: "max(12px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))" }}
    >
      <div
        className="pointer-events-auto flex w-full max-w-[420px] items-stretch gap-1 rounded-[30px] p-2 backdrop-blur-md sm:w-auto sm:max-w-full sm:gap-2 sm:p-2.5 compact-dock:w-full compact-dock:max-w-[560px] compact-dock:p-1.5"
        style={{
          background: "var(--mini-nav-bg, rgba(255, 255, 255, 0.96))",
          boxShadow: "var(--mini-nav-shadow, 0 18px 40px -18px rgba(11, 16, 36, 0.3), 0 0 0 1px rgba(240, 240, 250, 0.45))",
        }}
      >
        <DockButton action={home} icon={House} label={t("home")} active={active === "home"} testId="kiosk-dock-home" />
        <DockButton action={scan} icon={QrCode} label={t("scan")} primary testId="kiosk-dock-scan" />
        <DockButton action={inspection} icon={ShieldCheck} label={t("inspection")} active={active === "inspection"} testId="kiosk-dock-inspection" />
      </div>
    </nav>
  );
}

/**
 * Первый кадр новой страницы ждёт панель (`KIOSK_DOCK_ID`): React поднимает эту ссылку в `<head>`.
 * Только там, где панель точно есть в HTML страницы, — иначе первый кадр ждал бы конца страницы.
 */
export function KioskDockExpect() {
  return <link rel="expect" href={`#${KIOSK_DOCK_ID}`} blocking="render" />;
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
  const tone = primary
    ? "flex-[1.4] bg-[#5566f6] text-white focus-visible:ring-[#5566f6]/40 sm:min-w-[160px]"
    : active
      ? "flex-1 bg-[var(--mini-accent-soft,#eef1ff)] text-[var(--mini-accent-ink,#3848c7)] focus-visible:ring-[#5566f6]/40 sm:min-w-[120px]"
      : "flex-1 text-[var(--mini-text-muted,#63667a)] focus-visible:ring-[#5566f6]/40 active:bg-[var(--mini-surface-2,#f5f6ff)] sm:min-w-[120px]";
  const className = `mini-press flex !min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 rounded-[22px] px-1 text-center outline-none focus-visible:ring-4 sm:!min-h-[76px] sm:px-3 compact-dock:!min-h-12 compact-dock:flex-row compact-dock:px-1 ${tone}`;
  const body = (
    <>
      <Icon className="size-6 shrink-0 sm:size-8 compact-dock:size-5" strokeWidth={primary || active ? 2.2 : 1.9} aria-hidden />
      <span className="max-w-full text-[13px] font-semibold leading-tight [overflow-wrap:anywhere] [text-wrap:balance] sm:text-[17px] compact-dock:text-[14px]">{label}</span>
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
