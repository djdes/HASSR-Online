/**
 * Общий планшет (владелец, 2026-12-15): вверху справа одно состояние —
 * «Готова к работе» с зелёной галочкой, под ним ↻ и время обновления.
 * Без интернета — «Готова к работе без интернета», тоже с зелёной галочкой,
 * и под ним — что ждёт сеть: записи к отправке или обновление данных.
 *
 * Чистые функции (без браузера и Prisma) — для `node --test`; ими пользуются
 * шапка онлайн-экранов планшета и экран работы без связи.
 */

export type KioskSyncInput = {
  /** Сервер отвечает (`useReachable`). */
  online: boolean;
  /**
   * Работа без связи вообще возможна: у планшета есть поручитель (тот, кто
   * привязал планшет, работает в организации). Нет — данных не будет.
   */
  offlineAvailable?: boolean;
  /** На устройстве есть данные планшета для работы без связи. */
  hasData: boolean;
  /** Идёт обновление данных или отправка записей. */
  syncing: boolean;
  /** Последнее обновление по кнопке ↻ не удалось. */
  failed: boolean;
  /** Записей ждут отправки. */
  pending: number;
};

export type KioskSyncTitle = "ready" | "readyOffline" | "preparing" | "noNetwork";
export type KioskSyncDetail =
  | "updated"
  | "updating"
  | "updateFailed"
  | "sending"
  | "waitingRecords"
  | "waitingNetwork"
  | "loading"
  | "notLoaded"
  | "offlineOff";

export type KioskSyncStatus = {
  /** `ok` — зелёная галочка, `progress` — ↻ крутится, `warn` — нет данных и нет связи. */
  tone: "ok" | "progress" | "warn";
  title: KioskSyncTitle;
  detail: KioskSyncDetail;
  /** ↻ можно нажать: обновить сейчас (только при связи и когда ничего не идёт). */
  canRefresh: boolean;
  /** ↻ крутится. */
  spinning: boolean;
};

export function kioskSyncStatus(input: KioskSyncInput): KioskSyncStatus {
  const pending = Math.max(0, Math.floor(input.pending || 0));
  if (input.offlineAvailable === false) {
    return input.online
      ? { tone: "ok", title: "ready", detail: "offlineOff", canRefresh: false, spinning: false }
      : { tone: "warn", title: "noNetwork", detail: "offlineOff", canRefresh: false, spinning: false };
  }
  if (!input.online) {
    if (!input.hasData) return { tone: "warn", title: "noNetwork", detail: "notLoaded", canRefresh: false, spinning: false };
    return {
      tone: "ok",
      title: "readyOffline",
      detail: pending > 0 ? "waitingRecords" : "waitingNetwork",
      canRefresh: false,
      spinning: false,
    };
  }
  if (!input.hasData) {
    return { tone: "progress", title: "preparing", detail: "loading", canRefresh: !input.syncing, spinning: true };
  }
  if (input.syncing) return { tone: "ok", title: "ready", detail: pending > 0 ? "sending" : "updating", canRefresh: false, spinning: true };
  if (pending > 0) return { tone: "ok", title: "ready", detail: "sending", canRefresh: true, spinning: false };
  return { tone: "ok", title: "ready", detail: input.failed ? "updateFailed" : "updated", canRefresh: true, spinning: false };
}

/**
 * Когда обновлены данные — «сегодня в 14:30» или «12.12 в 14:30» (дата —
 * если не сегодня). Часовой пояс — устройства: планшет висит на кухне.
 */
export function kioskWhen(at: number, now: number, locale: string): { today: boolean; date: string; time: string } {
  const moment = new Date(at);
  const current = new Date(now);
  const today =
    moment.getFullYear() === current.getFullYear() &&
    moment.getMonth() === current.getMonth() &&
    moment.getDate() === current.getDate();
  const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(moment);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }).format(moment);
  return { today, date, time };
}

export type KioskPoint = { id: string; name: string };

/**
 * С каким объектом работает планшет (владелец, 2026-12-15). Планшет одного
 * объекта — только с ним, выбора нет. Планшет нескольких объектов или всей
 * организации — с выбранным в «Настройках планшета» (`chosen`), если такой
 * есть среди доступных; иначе со всеми своими объектами (`null`).
 *
 * `devicePoints` — объекты, к которым привязан планшет (пусто — вся
 * организация); `orgPoints` — объекты организации (для планшета всей организации).
 */
export function kioskWorkingPoint(input: {
  devicePoints: readonly KioskPoint[];
  orgPoints: readonly KioskPoint[];
  chosen: string | null | undefined;
}): { pointId: string | null; locked: boolean; choices: KioskPoint[] } {
  if (input.devicePoints.length === 1) return { pointId: input.devicePoints[0].id, locked: true, choices: [] };
  const choices = input.devicePoints.length > 1 ? [...input.devicePoints] : [...input.orgPoints];
  const pointId = input.chosen && choices.some((point) => point.id === input.chosen) ? input.chosen : null;
  return { pointId, locked: false, choices };
}
