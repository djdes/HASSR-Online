"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BookOpen, Printer, QrCode, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { KioskInstructionKind } from "./kiosk-instructions";

type TileAction = { href: string } | { onClick: () => void };

/**
 * Плитки главного экрана общего планшета (владелец, 2026-12-17: «Сканировать
 * QR сверху, больше и первой; ниже Проверка и Помощник СЕТАП — вдвое меньше
 * и менее заметно, чтобы даже на телефоне умещалось»), сверху вниз:
 * 1) «Сканировать QR» — во всю ширину, синяя, крупнее всего, с «Инструкцией»;
 * 2) Inspection and helper share a row only when both actions have enough room.
 *
 * Одни и те же на экране с интернетом и без него (там их действия свои).
 * Цвета — токены оболочки приложения с запасными значениями для экрана без
 * связи (у него своя светлая страница).
 *
 * Высоты с `!`: пол 48 px у кнопок оболочки задан по id (`#mini-root main
 * button`) и перебил бы `min-h-*`.
 */
export function KioskHomeTiles({
  onHelper,
  inspection,
  onScan,
  onInstruction,
  notLinked,
}: {
  onHelper: () => void;
  /** «Пришла проверка»; null — планшет не привязан, над плитками — `notLinked`. */
  inspection: TileAction | null;
  onScan: () => void;
  onInstruction: (kind: KioskInstructionKind) => void;
  notLinked?: ReactNode;
}) {
  const t = useTranslations("miniKiosk.home");
  return (
    <div className="flex flex-col gap-3 sm:gap-4" data-testid="kiosk-tiles">
      <div className="flex flex-col rounded-[30px] bg-[#5566f6] p-2.5 text-white md:flex-row sm:p-3">
        <button
          type="button"
          onClick={onScan}
          data-testid="kiosk-scan"
          className="mini-press flex !min-h-[144px] min-w-0 flex-1 items-center gap-3 rounded-[24px] px-3 py-4 text-left outline-none focus-visible:ring-4 focus-visible:ring-white/50 sm:!min-h-[180px] sm:gap-4 sm:px-4 lg:!min-h-[220px] lg:gap-7 lg:px-7 lg:py-8"
        >
          <span className="flex size-[clamp(48px,15vw,72px)] shrink-0 items-center justify-center rounded-[22px] bg-white/15 sm:size-20 lg:size-28 sm:rounded-[30px]">
            <QrCode className="size-8 sm:size-12 lg:size-16" strokeWidth={1.8} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-[clamp(20px,5.8vw,28px)] font-bold leading-tight tracking-[-0.015em] [overflow-wrap:anywhere] sm:text-[clamp(26px,4vw,44px)]">{t("scan")}</span>
            <span className="mt-1.5 block text-[15px] leading-snug text-white/85 sm:mt-2 sm:max-w-[560px] sm:text-[20px]">{t("scanHint")}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => onInstruction("scan")}
          data-testid="kiosk-scan-help"
          className="mini-press mt-1 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[18px] bg-white/15 text-[16px] font-semibold outline-none focus-visible:ring-4 focus-visible:ring-white/50 md:ml-3 md:mt-0 md:w-[152px] lg:w-[168px] md:flex-col md:gap-2.5 sm:rounded-[24px] sm:text-[18px]"
        >
          <BookOpen className="size-5 sm:size-8" aria-hidden />
          {t("instruction")}
        </button>
      </div>

      {inspection ? null : notLinked}

      <div className={`grid gap-3 sm:gap-4 ${inspection ? "grid-cols-1 min-[540px]:grid-cols-2" : "grid-cols-1"}`}>
        {inspection ? (
          <SmallTile
            icon={ShieldCheck}
            title={t("inspection")}
            hint={t("inspectionShort")}
            testId="kiosk-inspection"
            action={inspection}
            instruction={{ label: t("instruction"), onClick: () => onInstruction("inspection"), testId: "kiosk-inspection-help" }}
          />
        ) : null}
        <SmallTile icon={Printer} title={t("helper")} hint={t("helperShort")} testId="kiosk-helper" action={{ onClick: onHelper }} />
      </div>
    </div>
  );
}

/**
 * Keep the help action in its own column, outside the primary hit target.
 */
function SmallTile({
  icon: Icon,
  title,
  hint,
  testId,
  action,
  instruction,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  testId: string;
  action: TileAction;
  instruction?: { label: string; onClick: () => void; testId: string };
}) {
  const body = (
    <>
      <Icon className="size-6 shrink-0 text-[var(--mini-accent,#5566f6)] sm:size-8" strokeWidth={1.9} aria-hidden />
      <span className="min-w-0">
        <span className="block text-[16px] font-semibold leading-snug text-[var(--mini-text,#0b1024)] [overflow-wrap:break-word] sm:text-[21px] sm:leading-tight">
          {title}
        </span>
        <span className="mt-0.5 hidden text-[15px] leading-snug text-[var(--mini-text-muted,#63667a)] sm:block">{hint}</span>
      </span>
    </>
  );
  const actionClass =
    "mini-press flex !min-h-[64px] min-w-0 flex-1 items-center gap-2.5 rounded-[18px] px-3 py-2.5 text-left outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:!min-h-[84px] lg:gap-4 lg:px-4";
  return (
    <div className="flex min-w-0 rounded-[24px] bg-[var(--mini-surface-1,#ffffff)] p-1.5">
      {"href" in action ? (
        <Link href={action.href} className={actionClass} data-testid={testId}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={action.onClick} className={actionClass} data-testid={testId}>
          {body}
        </button>
      )}
      {instruction ? (
        <button
          type="button"
          onClick={instruction.onClick}
          data-testid={instruction.testId}
          aria-label={instruction.label}
          className="mini-press inline-flex size-12 shrink-0 self-center items-center justify-center gap-1.5 rounded-[14px] text-[15px] font-medium text-[var(--mini-text-muted,#63667a)] outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 min-[1100px]:w-auto min-[1100px]:px-3"
        >
          <BookOpen className="size-5 sm:size-4" aria-hidden />
          <span className="sr-only min-[1100px]:not-sr-only">{instruction.label}</span>
        </button>
      ) : null}
    </div>
  );
}
