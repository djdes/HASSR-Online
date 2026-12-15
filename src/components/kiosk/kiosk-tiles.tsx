"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BookOpen, ChevronRight, Printer, QrCode, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { KioskInstructionKind } from "./kiosk-instructions";

type TileAction = { href: string } | { onClick: () => void };

/**
 * Плитки главного экрана общего планшета (владелец, 2026-12-15), сверху вниз:
 * 1) «Помощник СЕТАП» — большая, во всю ширину, своим тёмным цветом: печать
 *    этикеток; 2) «Пришла проверка» — светлая, с «Инструкцией»; 3) «Сканировать
 *    QR» — синяя, с «Инструкцией». Вторая и третья на планшете — рядом,
 *    одного размера; на узком экране — одна под другой.
 *
 * Одни и те же на экране с интернетом и без него (там их действия свои).
 */
export function KioskHomeTiles({
  onHelper,
  inspection,
  onScan,
  onInstruction,
  notLinked,
}: {
  onHelper: () => void;
  /** «Пришла проверка»; null — планшет не привязан, на её месте `notLinked`. */
  inspection: TileAction | null;
  onScan: () => void;
  onInstruction: (kind: KioskInstructionKind) => void;
  notLinked?: ReactNode;
}) {
  const t = useTranslations("miniKiosk.home");
  return (
    <div className="flex flex-col gap-4 sm:gap-5" data-testid="kiosk-tiles">
      <button
        type="button"
        onClick={onHelper}
        data-testid="kiosk-helper"
        className="mini-press flex w-full flex-col items-center gap-4 rounded-[28px] bg-[#0b1024] px-6 py-6 text-center text-white outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:flex-row sm:gap-6 sm:px-8 sm:py-7 sm:text-left"
      >
        <span className="flex size-20 shrink-0 items-center justify-center rounded-[24px] bg-white/12 sm:size-24">
          <Printer className="size-11 sm:size-12" strokeWidth={1.8} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[28px] font-bold leading-tight tracking-[-0.01em] sm:text-[34px]">{t("helper")}</span>
          <span className="mt-1.5 block text-[17px] leading-snug text-white/80 sm:text-[19px]">{t("helperHint")}</span>
        </span>
        <ChevronRight className="hidden size-9 shrink-0 text-white/70 sm:block" aria-hidden />
      </button>

      <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
        {inspection ? (
          <KioskTile
            tone="neutral"
            icon={ShieldCheck}
            title={t("inspection")}
            hint={t("inspectionHint")}
            testId="kiosk-inspection"
            action={inspection}
            instruction={{ label: t("instruction"), onClick: () => onInstruction("inspection"), testId: "kiosk-inspection-help" }}
          />
        ) : (
          notLinked
        )}
        <KioskTile
          tone="primary"
          icon={QrCode}
          title={t("scan")}
          hint={t("scanHint")}
          testId="kiosk-scan"
          action={{ onClick: onScan }}
          instruction={{ label: t("instruction"), onClick: () => onInstruction("scan"), testId: "kiosk-scan-help" }}
        />
      </div>
    </div>
  );
}

/**
 * Плитка: крупная иконка, название и пояснение по центру, под ними —
 * «Инструкция». Цвета — токены оболочки приложения с запасными значениями
 * для экрана без связи (у него своя светлая страница).
 */
function KioskTile({
  tone,
  icon: Icon,
  title,
  hint,
  testId,
  action,
  instruction,
}: {
  tone: "primary" | "neutral";
  icon: LucideIcon;
  title: string;
  hint: string;
  testId: string;
  action: TileAction;
  instruction: { label: string; onClick: () => void; testId: string };
}) {
  const primary = tone === "primary";
  const body = (
    <>
      <span
        className={`flex size-20 shrink-0 items-center justify-center rounded-[24px] sm:size-24 ${
          primary ? "bg-white/15 text-white" : "bg-[#fff4e5] text-[#b25e00]"
        }`}
      >
        <Icon className="size-11 sm:size-12" strokeWidth={1.8} aria-hidden />
      </span>
      <span className={`block text-[28px] font-bold leading-tight tracking-[-0.01em] sm:text-[32px] ${primary ? "text-white" : "text-[var(--mini-text,#0b1024)]"}`}>
        {title}
      </span>
      <span className={`block max-w-[360px] text-[17px] leading-snug sm:text-[18px] ${primary ? "text-white/85" : "text-[var(--mini-text-muted,#63667a)]"}`}>
        {hint}
      </span>
    </>
  );
  const actionClass =
    "mini-press flex flex-1 flex-col items-center justify-center gap-3 rounded-[22px] px-5 py-7 text-center outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:min-h-[260px] sm:gap-4";
  return (
    <div className={`flex flex-col rounded-[28px] p-2.5 ${primary ? "bg-[#5566f6]" : "bg-[var(--mini-surface-1,#ffffff)]"}`}>
      {"href" in action ? (
        <Link href={action.href} className={actionClass} data-testid={testId}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={action.onClick} className={actionClass} data-testid={testId}>
          {body}
        </button>
      )}
      <button
        type="button"
        onClick={instruction.onClick}
        data-testid={instruction.testId}
        className={`mini-press inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-[20px] text-[18px] font-semibold ${
          primary ? "bg-white/15 text-white" : "bg-[var(--mini-surface-2,#f5f6ff)] text-[var(--mini-accent-ink,#3848c7)]"
        }`}
      >
        <BookOpen className="size-6" aria-hidden />
        {instruction.label}
      </button>
    </div>
  );
}
