import { formatAdminAlert } from "@/lib/admin-alert-format";
import { formatSlotDay, formatSlotTime } from "@/lib/demo-slots";
import { signupSourceShort, signupSourceSummary, type SignupSourceSnapshot } from "@/lib/signup-channel";

/**
 * Заявка «Покажите мне за 15 минут»: человек оставляет имя и телефон,
 * админ получает сигнал «позвоните в течение часа», заявка ложится в
 * общий список заявок на услуги (`ServiceRequest`, ключ `demo-call`) —
 * со статусами и отметками доставки, как у остальных заявок.
 *
 * Чистый модуль: константы, разбор и тексты. Сервер — `/api/demo-request`.
 */

export const DEMO_SERVICE_KEY = "demo-call";
export const DEMO_SERVICE_TITLE = "Показ WeSetup за 15 минут";

export const DEMO_WHEN = ["today", "tomorrow", "week"] as const;
export type DemoWhen = (typeof DEMO_WHEN)[number];

export const DEMO_WHEN_LABEL: Record<DemoWhen, string> = {
  today: "сегодня",
  tomorrow: "завтра",
  week: "на этой неделе",
};

/** Цифр в телефоне — хотя бы на короткий городской номер. */
export function hasEnoughPhoneDigits(phone: string): boolean {
  return phone.replace(/\D/g, "").length >= 6;
}

export type DemoRequest = {
  name: string;
  phone: string;
  /** «Перезвоните мне»: когда удобно. null — выбрано время (`slot`). */
  when: DemoWhen | null;
  /** Выбранное время показа, ISO; null — «перезвоните». */
  slot?: string | null;
  /** Почта для приглашения в календарь (необязательно). */
  email?: string | null;
  topic: string | null;
  /** Где нажали кнопку: pricing, niche:cafe, home, autofill… */
  place: string;
  source: SignupSourceSnapshot | null;
  organizationName: string | null;
};

/** «пн, 3 ноября, 11:30 (МСК)» — время показа для админа. */
export function demoSlotLabel(slot: string): string {
  return `${formatSlotDay(slot, "ru")}, ${formatSlotTime(slot)} (МСК)`;
}

function whenLine(request: DemoRequest): string {
  if (request.slot) return `Записались на: ${demoSlotLabel(request.slot)}`;
  return `Когда удобно: ${request.when ? DEMO_WHEN_LABEL[request.when] : "не указано"}`;
}

/** Комментарий к заявке в списке ROOT: всё, что не легло в отдельные поля. */
export function composeDemoComment(request: DemoRequest): string {
  return [
    whenLine(request),
    request.email ? `Почта: ${request.email}` : null,
    request.topic ? `Что показать: ${request.topic}` : null,
    request.place ? `Кнопка: ${request.place}` : null,
    `Источник: ${signupSourceSummary(request.source)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Сигнал админу в Telegram (HTML): позвонить, пока человек ждёт. */
export function composeDemoAlert(request: DemoRequest, escape: (value: string) => string): string {
  // Источник коротко (спека visit-source-2026-11); полная сводка — в комментарии заявки.
  const source = signupSourceShort(request.source);
  return formatAdminAlert({
    icon: "📅",
    title: request.slot
      ? `Показ за 15 минут: ${escape(demoSlotLabel(request.slot))}`
      : "Показ за 15 минут — позвоните в течение часа",
    fields: [
      ["👤", "Имя", escape(request.name)],
      ["📞", "Телефон", escape(request.phone)],
      request.email ? ["✉️", "Почта", escape(request.email)] : null,
      request.organizationName ? ["🏢", "Организация", escape(request.organizationName)] : null,
      request.slot ? null : ["🕐", "Когда удобно", request.when ? DEMO_WHEN_LABEL[request.when] : "не указано"],
      request.topic ? ["💬", "Что показать", escape(request.topic)] : null,
      source ? ["📊", "Источник", escape(source)] : null,
      request.place ? ["🔘", "Кнопка", `«${escape(request.place)}»`] : null,
    ],
    note: request.slot ? "🕐 Записались на время — позвоните в назначенный час" : null,
  });
}
