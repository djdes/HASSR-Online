import { moscowDateKey } from "@/lib/channel-autopost/topics";

/**
 * Еженедельное видео о сервисе — расписание, без БД и сети.
 * Ключ недели — дата понедельника по Москве (UTC+3, без летнего времени).
 * Видео на неделю можно заводить с понедельника 08:00 МСК до воскресенья.
 */

const MSK_OFFSET_MS = 3 * 3600_000;
const MONDAY = 1;
const SUNDAY = 0;
const START_MINUTES = 8 * 60;

export function videoWeekKey(now: Date): string | null {
  const shifted = new Date(now.getTime() + MSK_OFFSET_MS);
  const weekday = shifted.getUTCDay();
  const minutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  if (weekday === SUNDAY) return null;
  if (weekday === MONDAY && minutes < START_MINUTES) return null;
  const today = moscowDateKey(now);
  return new Date(Date.parse(`${today}T00:00:00Z`) - (weekday - MONDAY) * 86_400_000).toISOString().slice(0, 10);
}
