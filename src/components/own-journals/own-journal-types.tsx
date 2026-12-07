"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import {
  CalendarClock,
  Camera,
  CircleCheck,
  CircleDot,
  Hash,
  Info,
  LayoutList,
  ListChecks,
  PenLine,
  SlidersHorizontal,
  SquareCheck,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { ChecklistQuestion } from "@/lib/custom-checklists";
import type { OwnJournalLabels } from "@/lib/own-journal-sheet";

export type OwnJournalQuestionType = ChecklistQuestion["type"];

/** Значки блоков палитры и строк структуры — один значок на тип ответа. */
export const OWN_JOURNAL_TYPE_ICONS: Record<OwnJournalQuestionType, LucideIcon> = {
  yes_no: CircleCheck,
  scale: SlidersHorizontal,
  choice: CircleDot,
  multi: ListChecks,
  number: Hash,
  checkbox: SquareCheck,
  datetime: CalendarClock,
  photo: Camera,
  text: Type,
  info: Info,
  signature: PenLine,
};
export const OWN_JOURNAL_SECTION_ICON = LayoutList;

/** Подписи ответов в клетках листа на языке человека. */
export function useOwnJournalLabels(): OwnJournalLabels {
  const t = useTranslations("ownJournals.sheet.answers");
  return useMemo(
    () => ({
      yes: t("yes"),
      no: t("no"),
      na: t("na"),
      checked: t("checked"),
      unchecked: t("unchecked"),
      signed: t("signed"),
      photos: (count: number) => t("photos", { count: String(count) }),
    }),
    [t],
  );
}
