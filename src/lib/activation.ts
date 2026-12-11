/**
 * Первые 14 дней клиента (владелец, 2026-12-11): по шагам видно, начал ли
 * он работать — вошёл, подключил Telegram, сделал первую запись, завёл
 * сотрудников. Застрял — задача CRM: на 3-й день нет входа, на 7-й нет ни
 * одной записи. Модуль чистый: считает по фактам, которые собирает
 * `activation.server.ts`.
 */

export const ACTIVATION_WINDOW_DAYS = 14;
export const ACTIVATION_STEPS = ["signedIn", "telegram", "firstRecord", "staff"] as const;
export type ActivationStep = (typeof ACTIVATION_STEPS)[number];

/** С какого дня жизни организации (с 0) несделанный шаг — повод для задачи. */
export const ACTIVATION_TASK_DAY: Partial<Record<ActivationStep, number>> = { signedIn: 3, firstRecord: 7 };

export type ActivationFacts = {
  createdAt: Date;
  signedIn: boolean;
  telegram: boolean;
  firstRecord: boolean;
  staff: boolean;
};

export type ActivationView = {
  day: number;
  done: Record<ActivationStep, boolean>;
  completed: number;
  /** Шаги, по которым пора ставить задачу. */
  stuck: ActivationStep[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function activationDay(createdAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS));
}

export function activationView(facts: ActivationFacts, now: Date): ActivationView {
  const day = activationDay(facts.createdAt, now);
  const done: Record<ActivationStep, boolean> = {
    signedIn: facts.signedIn,
    telegram: facts.telegram,
    firstRecord: facts.firstRecord,
    staff: facts.staff,
  };
  const stuck = ACTIVATION_STEPS.filter((step) => {
    const from = ACTIVATION_TASK_DAY[step];
    return from !== undefined && !done[step] && day >= from;
  });
  return { day, done, completed: ACTIVATION_STEPS.filter((step) => done[step]).length, stuck };
}

export function activationTaskKey(organizationId: string, step: ActivationStep): string {
  return `activation:${organizationId}:${step}`;
}

/**
 * Крон CRM идёт каждые 5 минут; задачи активации считаем раз в час в рабочее
 * время по Москве (9:00–19:59): ночью звонить некому, а дубли и так отсекает
 * `dedupeKey`.
 */
export function activationRunDue(now: Date): boolean {
  const msk = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const hour = msk.getUTCHours();
  return hour >= 9 && hour <= 19 && msk.getUTCMinutes() < 5;
}

/** Люди, которых завели заселение демо и «Сотрудники-примеры», — не сотрудники клиента. */
export const SEEDED_STAFF_EMAIL_DOMAIN = "@wesetup.local";

export function isSeededStaffEmail(email: string | null | undefined): boolean {
  const value = (email ?? "").trim().toLowerCase();
  return value.endsWith(SEEDED_STAFF_EMAIL_DOMAIN) && (value.startsWith("demo-") || value.startsWith("staff-"));
}

export const ACTIVATION_TASK_TITLES: Partial<Record<ActivationStep, string>> = {
  signedIn: "Не вошёл в кабинет",
  firstRecord: "Нет ни одной записи",
};

export function activationTaskNote(step: ActivationStep, view: { completed: number; createdAt: Date }): string {
  const date = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric" }).format(view.createdAt);
  const what = step === "signedIn" ? "никто не вошёл в кабинет" : "в журналах нет ни одной записи";
  return [
    `Кабинет создан ${date}; на ${ACTIVATION_TASK_DAY[step]}-й день ${what}.`,
    `Сделано шагов: ${view.completed} из ${ACTIVATION_STEPS.length} (вход, Telegram, первая запись, сотрудники). Позвоните и помогите начать.`,
  ].join("\n");
}
