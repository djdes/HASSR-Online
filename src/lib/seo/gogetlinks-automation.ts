/**
 * Switches and run history for every automatic GoGetLinks step of the 10-minute cron.
 * One place that says what runs on its own, when it last ran and how to turn it off.
 * Pure: storage lives in gogetlinks-automation.server.ts.
 */

export type GglAutomationId =
  | "prepare"
  | "recycle"
  | "reopen"
  | "replies"
  | "placements"
  | "inspect"
  | "recheck"
  | "remind"
  | "approval_buttons"
  | "digest"
  | "autopilot";

export interface GglAutomationInfo {
  id: GglAutomationId;
  title: string;
  /** What it does, in plain words. */
  does: string;
  /** How often it runs. */
  when: string;
  /** Spends money or accepts placements on its own. */
  spends: boolean;
  /** What changes if it is turned off. */
  ifOff: string;
}

export const GGL_AUTOMATIONS: readonly GglAutomationInfo[] = [
  {
    id: "autopilot",
    title: "Автопилот закупок",
    does: "Сам покупает 🟢 слоты в их день в пределах бюджета. Перед покупкой пишет в Telegram «куплю через N ч» с кнопкой «Отменить».",
    when: "Каждые 10 минут",
    spends: true,
    ifOff: "Слоты ждут, пока вы подтвердите их вручную.",
  },
  {
    id: "inspect",
    title: "Проверка размещений ИИ (и автоприёмка)",
    does: "Когда вебмастер разместил ссылку, проверяет страницу: ссылка, анкор, индексация, текст. Если включена автоприёмка и всё в порядке — принимает работу сама.",
    when: "Каждые 10 минут",
    spends: true,
    ifOff: "Размещения на проверке ждут вас; GoGetLinks примет их сам через несколько дней.",
  },
  {
    id: "prepare",
    title: "Подготовка слотов",
    does: "Создаёт слоты по плану на 7 дней вперёд, подбирает донора, анкор и пишет статью.",
    when: "Каждые 10 минут",
    spends: false,
    ifOff: "Новые слоты не появятся, уже подготовленные останутся.",
  },
  {
    id: "recycle",
    title: "Замена отказавших доноров",
    does: "Если вебмастер отказал, переносит слот на резервного донора.",
    when: "Каждые 10 минут",
    spends: false,
    ifOff: "Отказанные слоты останутся без донора, пока вы не замените его вручную.",
  },
  {
    id: "reopen",
    title: "Открытие закрытой кампании",
    does: "GoGetLinks закрывает кампанию после 30 дней без активности — открываем её обратно.",
    when: "Каждые 10 минут",
    spends: false,
    ifOff: "Закрытую кампанию нужно открывать в GoGetLinks вручную.",
  },
  {
    id: "replies",
    title: "Ответы вебмастеров",
    does: "Присылает новые сообщения вебмастеров в Telegram с черновиком ответа от ИИ. Отправляете вы — одной кнопкой.",
    when: "Каждые 10 минут",
    spends: false,
    ifOff: "Сообщения видны только во вкладке «Чаты».",
  },
  {
    id: "placements",
    title: "Уведомления о размещениях",
    does: "Пишет в Telegram, когда размещение ждёт проверки, с кнопкой «Принять».",
    when: "Каждые 10 минут",
    spends: false,
    ifOff: "О размещениях узнаете только на сайте.",
  },
  {
    id: "approval_buttons",
    title: "Кнопки подтверждения в Telegram",
    does: "Присылает каждый готовый слот дня с кнопкой «Подтвердить закупку».",
    when: "Каждые 10 минут, один раз на слот",
    spends: false,
    ifOff: "Подтверждать слоты можно только на сайте.",
  },
  {
    id: "recheck",
    title: "Перепроверка купленных ссылок",
    does: "Раз в 30 дней открывает страницы доноров и проверяет, что ссылка на месте. Если сняли — предупреждает и ставит донора в чёрный список.",
    when: "Каждые 10 минут, по несколько ссылок",
    spends: false,
    ifOff: "О снятых ссылках вы не узнаете.",
  },
  {
    id: "remind",
    title: "Напоминания вебмастерам",
    does: "Через 7 дней без ответа вежливо напоминает вебмастеру, через 14 — советует вам отменить заявку.",
    when: "Каждые 10 минут, раз в неделю на заявку",
    spends: false,
    ifOff: "Зависшие заявки придётся отслеживать самим.",
  },
  {
    id: "digest",
    title: "Сводка в 10:00",
    does: "Каждое утро в Telegram: что купили, что ждёт вас, баланс и прогноз.",
    when: "Раз в день, 10:00 МСК",
    spends: false,
    ifOff: "Утренней сводки не будет.",
  },
];

export interface GglAutomationSettings {
  /** Global pause: every step below stops; cabinet sync keeps running (it only reads). */
  paused: boolean;
  off: GglAutomationId[];
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface GglAutomationRun {
  at: string;
  ok: boolean;
  /** Short Russian result, e.g. «подготовлено 2». */
  note?: string | null;
}

export interface GglAutomationRuns {
  lastPassAt: string | null;
  steps: Partial<Record<GglAutomationId, GglAutomationRun>>;
}

const IDS = new Set<string>(GGL_AUTOMATIONS.map((a) => a.id));

export const DEFAULT_GGL_AUTOMATION_SETTINGS: GglAutomationSettings = {
  paused: false,
  off: [],
  updatedAt: null,
  updatedByName: null,
};

export function parseGglAutomationSettings(raw: string | null | undefined): GglAutomationSettings {
  if (!raw) return { ...DEFAULT_GGL_AUTOMATION_SETTINGS, off: [] };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const off = Array.isArray(value.off)
      ? [...new Set(value.off.filter((id): id is GglAutomationId => typeof id === "string" && IDS.has(id)))]
      : [];
    return {
      paused: value.paused === true,
      off,
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
      updatedByName: typeof value.updatedByName === "string" ? value.updatedByName : null,
    };
  } catch {
    return { ...DEFAULT_GGL_AUTOMATION_SETTINGS, off: [] };
  }
}

export function parseGglAutomationRuns(raw: string | null | undefined): GglAutomationRuns {
  const empty: GglAutomationRuns = { lastPassAt: null, steps: {} };
  if (!raw) return empty;
  try {
    const value = JSON.parse(raw) as Partial<GglAutomationRuns>;
    const steps: GglAutomationRuns["steps"] = {};
    for (const [id, run] of Object.entries(value.steps ?? {})) {
      if (IDS.has(id) && run && typeof run.at === "string") {
        steps[id as GglAutomationId] = { at: run.at, ok: run.ok !== false, note: typeof run.note === "string" ? run.note : null };
      }
    }
    return { lastPassAt: typeof value.lastPassAt === "string" ? value.lastPassAt : null, steps };
  } catch {
    return empty;
  }
}

export function isGglAutomationOn(settings: GglAutomationSettings, id: GglAutomationId): boolean {
  return !settings.paused && !settings.off.includes(id);
}

export function applyGglAutomationToggle(
  settings: GglAutomationSettings,
  patch: { paused?: boolean; id?: GglAutomationId; on?: boolean },
  actorName: string,
  now: Date,
): GglAutomationSettings {
  let off = settings.off;
  if (patch.id && patch.on !== undefined) {
    off = patch.on ? off.filter((id) => id !== patch.id) : [...new Set([...off, patch.id])];
  }
  return {
    paused: patch.paused ?? settings.paused,
    off,
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  };
}
