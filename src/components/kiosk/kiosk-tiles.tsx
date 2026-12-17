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
 * 2) «Пришла проверка» и 3) «Помощник СЕТАП» — рядом в одну строку, спокойные
 *    светлые плитки вдвое ниже, у проверки — маленькая «Инструкция».
 *
 * Одни и те же на экране с интернетом и без него (там их действия свои).
 * Цвета — токены оболочки приложения с запасными значениями для экрана без
 * связи (у него своя светлая страница).
 *
 * Высоты с `!`: пол 48 px у кнопок оболочки задан по id (`#mini-root main
 * button`) и перебил бы `min-h-*`. Сетка «Проверка | Помощник» —
 * `no-mobile-shrink`: правило кабинета сжимает `grid-cols-2` в одну колонку
 * на телефонах до 389 px.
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
      <div className="flex flex-col rounded-[30px] bg-[#5566f6] p-2.5 text-white sm:flex-row sm:p-3">
        <button
          type="button"
          onClick={onScan}
          data-testid="kiosk-scan"
          className="mini-press flex !min-h-[168px] flex-1 items-center gap-4 rounded-[24px] px-3 py-4 text-left outline-none focus-visible:ring-4 focus-visible:ring-white/50 sm:!min-h-[220px] sm:gap-7 sm:px-7 sm:py-8"
        >
          <span className="flex size-[72px] shrink-0 items-center justify-center rounded-[22px] bg-white/15 sm:size-28 sm:rounded-[30px]">
            <QrCode className="size-10 sm:size-16" strokeWidth={1.8} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-[28px] font-bold leading-[1.1] tracking-[-0.015em] sm:text-[44px]">{t("scan")}</span>
            <span className="mt-1.5 block text-[15px] leading-snug text-white/85 sm:mt-2 sm:max-w-[560px] sm:text-[20px]">{t("scanHint")}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => onInstruction("scan")}
          data-testid="kiosk-scan-help"
          className="mini-press mt-1 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[18px] bg-white/15 text-[16px] font-semibold outline-none focus-visible:ring-4 focus-visible:ring-white/50 sm:ml-3 sm:mt-0 sm:w-[168px] sm:flex-col sm:gap-2.5 sm:rounded-[24px] sm:text-[18px]"
        >
          <BookOpen className="size-5 sm:size-8" aria-hidden />
          {t("instruction")}
        </button>
      </div>

      {inspection ? null : notLinked}

      <div className={`no-mobile-shrink grid gap-3 sm:gap-4 ${inspection ? "grid-cols-2" : "grid-cols-1"}`}>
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
 * Маленькая спокойная плитка: значок цветом акцента, название и пара слов
 * (подпись — с планшета, на телефоне не помещается). На телефоне плитка в
 * полэкрана — значок над названием, чтобы слова не рвались посередине.
 * «Инструкция» не добавляет плитке строки (плитка не выше половины скана):
 * на телефоне — значок книги в правом верхнем углу, на планшете — тихая
 * кнопка справа.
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
    "mini-press flex !min-h-[64px] min-w-0 flex-1 flex-col items-start justify-center gap-2.5 rounded-[18px] px-3 py-2.5 text-left outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:!min-h-[84px] sm:flex-row sm:items-center sm:gap-4 sm:px-4";
  return (
    <div className="relative flex rounded-[24px] bg-[var(--mini-surface-1,#ffffff)] p-1.5">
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
          className="mini-press absolute right-1 top-1 inline-flex size-11 !min-h-11 items-center justify-center gap-1.5 rounded-[14px] text-[15px] font-medium text-[var(--mini-text-muted,#63667a)] outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/40 sm:static sm:size-auto sm:!min-h-12 sm:shrink-0 sm:self-center sm:px-4"
        >
          <BookOpen className="size-5 sm:size-4" aria-hidden />
          <span className="sr-only sm:not-sr-only">{instruction.label}</span>
        </button>
      ) : null}
    </div>
  );
}
