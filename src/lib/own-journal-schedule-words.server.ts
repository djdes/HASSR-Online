import { getLocale, getTranslations } from "next-intl/server";
import type { ScheduleWords } from "@/lib/own-journal-schedule";

/**
 * Расписание словами на языке интерфейса — для шапки листа и карточек
 * («Каждый день до 10:00»). Те же фразы, что в разделе чек-листов
 * (`checklistPages.common.schedule`), день недели — по локали.
 */
export async function scheduleWords(): Promise<ScheduleWords> {
  const [t, locale] = await Promise.all([getTranslations("checklistPages.common.schedule"), getLocale()]);
  const tag = locale === "uz" ? "uz-Latn-UZ" : locale === "en" ? "en-GB" : "ru-RU";
  const weekdayFormat = new Intl.DateTimeFormat(tag, { weekday: "long", timeZone: "UTC" });
  // 2024-01-01 — понедельник: 1 = пн … 7 = вс.
  const weekday = (n: number) => weekdayFormat.format(new Date(Date.UTC(2024, 0, n)));
  return {
    daily: (time) => t("daily", { time }),
    weekly: (day, time) => t("weekly", { weekday: weekday(day), time }),
    monthly: (day, time) => t("monthly", { day: String(day), time }),
  };
}
