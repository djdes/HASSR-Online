import { ownJournalFillAllowed, type OwnJournalSheet } from "@/lib/own-journals";
import { ownJournalPath } from "@/lib/own-journal-schedule";

/**
 * Ссылки своего журнала (2026-12-08): адрес для QR-кода и для Telegram.
 * QR ведёт на страницу журнала с окном записи (вход — как обычно); ссылка в
 * Telegram — `/start` бота с журналом в параметре, бот отвечает кнопкой «Открыть
 * журнал». Чистые правила; база и бот — в `own-journal-bot.server.ts`.
 */

/** Параметр `/start` с журналом: «oj_<id>». Не пересекается с приглашением (`inv_`). */
export const OWN_JOURNAL_START_PREFIX = "oj_";
/** Telegram принимает в параметре `/start` до 64 знаков из A–Z, a–z, 0–9, «_» и «-». */
const START_PARAM = /^[A-Za-z0-9_-]{1,64}$/;

export function ownJournalStartPayload(journalId: string): string | null {
  const payload = `${OWN_JOURNAL_START_PREFIX}${journalId}`;
  return journalId.length > 0 && START_PARAM.test(payload) ? payload : null;
}

/** Журнал из параметра `/start`; чужой параметр — null. */
export function parseOwnJournalStartPayload(payload: string): string | null {
  if (!payload.startsWith(OWN_JOURNAL_START_PREFIX) || !START_PARAM.test(payload)) return null;
  return payload.slice(OWN_JOURNAL_START_PREFIX.length) || null;
}

/** Адрес для QR-кода: страница журнала с открытым окном записи. */
export function ownJournalFillUrl(origin: string, journalId: string): string {
  return `${origin.replace(/\/+$/, "")}${ownJournalPath(journalId, true)}`;
}

/** Ссылка «Открыть в Telegram»; без имени бота или с неподходящим id журнала — null. */
export function ownJournalTelegramUrl(botUsername: string | null | undefined, journalId: string): string | null {
  const bot = (botUsername ?? "").trim().replace(/^@/, "");
  const payload = ownJournalStartPayload(journalId);
  return bot && /^[A-Za-z0-9_]{3,64}$/.test(bot) && payload ? `https://t.me/${bot}?start=${payload}` : null;
}

/**
 * Отдаёт ли бот журнал человеку: у него есть запись в журналы чек-листов, журнал
 * ведётся на его точке и, если выбрано «Кто заполняет», его должностью.
 * Руководство видит журналы всех точек; сотрудник без точек работает на всех.
 */
export function ownJournalBotAllowed(input: {
  sheet: Pick<OwnJournalSheet, "buildingIds" | "positionIds">;
  canWrite: boolean;
  /** Ведёт журналы (`journals.manage`). */
  manager: boolean;
  /** Руководство организации: все точки. */
  fullAccess: boolean;
  positionId: string | null;
  personPoints: readonly string[];
  livePoints: readonly string[];
}): boolean {
  if (!input.canWrite) return false;
  if (!ownJournalFillAllowed(input.sheet, { manager: input.manager, positionId: input.positionId })) return false;
  if (input.fullAccess || input.sheet.buildingIds.length === 0) return true;
  const mine = input.personPoints.filter((id) => input.livePoints.includes(id));
  return mine.length === 0 || input.sheet.buildingIds.some((id) => mine.includes(id));
}
