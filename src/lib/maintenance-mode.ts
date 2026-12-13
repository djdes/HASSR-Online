/**
 * «Режим работ» организации (2026-12-12): платформа настраивает аккаунт
 * клиента, и сотрудники вместо кабинета и QR-форм видят одно спокойное
 * сообщение с телефоном. Флаг — `Organization.maintenanceMode`, ставится
 * чекбоксом в карточке клиента в панели платформы.
 *
 * Чистый модуль без БД и React: текст читают и страницы кабинета, и
 * HTML-страница QR-журнала (`/journal-fill`), и тесты. Пауза пробного,
 * напоминания и уведомления — `maintenance-admin.server.ts`.
 */

import { COMPANY_PHONE, COMPANY_MOBILE } from "@/lib/company-contacts";
import { formalGreeting } from "@/lib/russian-names";

export const MAINTENANCE_TITLE = "Идёт настройка аккаунта";

/** Телефоны на экране — основной и мобильный, как на визитке. */
export const MAINTENANCE_PHONES = [COMPANY_PHONE, COMPANY_MOBILE] as const;

export type MaintenanceCopy = {
  /** «Уважаемый Антон Игоревич!»; без имени — «Добрый день!». */
  greeting: string;
  lead: string;
  note: string;
};

/** Стандартный текст экрана; в карточке клиента его можно заменить своим. */
export const MAINTENANCE_DEFAULT_LEAD =
  "В данный момент ведётся настройка вашего аккаунта. Скоро всё будет готово — журналы, сотрудники и QR-коды откроются автоматически.";

/** Свой текст в карточке — не длиннее этого. */
export const MAINTENANCE_MESSAGE_MAX = 600;

/**
 * Текст экрана. Имя — полное ФИО сотрудника («Муханов Антон Игоревич»):
 * обращаемся по имени и отчеству. Служебные имена-почты (мгновенная
 * регистрация кладёт в имя почту) за имя не считаем. `message` — свой текст
 * из карточки клиента вместо стандартного.
 */
export function maintenanceCopy(personName: string | null | undefined, message?: string | null): MaintenanceCopy {
  const name = (personName ?? "").trim();
  const usable = name && !name.includes("@") ? name : null;
  return {
    greeting: formalGreeting(usable),
    lead: message?.trim() || MAINTENANCE_DEFAULT_LEAD,
    note: "Если есть вопросы или нужно срочно — позвоните нам, мы на связи:",
  };
}

/** Ответственный менеджер клиента на экране: «Ваш менеджер — …». */
export type MaintenanceManager = { name: string; phone: string | null };

/** Что показать на экране организации в режиме работ. */
export type MaintenanceView = {
  organizationId: string;
  message: string | null;
  manager: MaintenanceManager | null;
};

/** Телефон для ссылки tel: — только цифры и плюс. */
export function telHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  return digits.startsWith("8") && digits.length === 11 ? `+7${digits.slice(1)}` : digits;
}

/** Телефон из формы «Перезвоните мне»: 10–15 цифр, иначе null. */
export function normalizeCallbackPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  if (digits.length === 10) return `+7${digits}`;
  if (digits.length === 11 && digits.startsWith("8")) return `+7${digits.slice(1)}`;
  return `+${digits}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Через сколько дней режима работ менеджеру приходит задача «проверьте, не забыли ли». */
export const MAINTENANCE_STALE_DAYS = 7;

/** Попытки входа одного человека в одном канале пишем не чаще раза в 30 минут. */
export const MAINTENANCE_ATTEMPT_THROTTLE_MS = 30 * 60 * 1000;

/** Сколько полных и неполных суток стоял режим работ (на столько продлеваем пробный). */
export function maintenancePausedDays(startedAt: Date, now: Date): number {
  const ms = now.getTime() - startedAt.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.ceil(ms / DAY_MS);
}

/**
 * Пробный период на паузе: пока шла настройка, клиент не работал — его дни
 * возвращаются. Продлеваем, только если пробный ещё шёл, когда режим
 * включили; иначе (уже платит или пробный кончился раньше) — null.
 */
export function extendedTrialEnd(trialEnd: Date, startedAt: Date, pausedDays: number): Date | null {
  if (pausedDays <= 0) return null;
  if (trialEnd.getTime() <= startedAt.getTime()) return null;
  return new Date(trialEnd.getTime() + pausedDays * DAY_MS);
}

/**
 * Ключ задачи «режим работ стоит долго»: одна задача на каждую полную
 * неделю режима (7, 14, 21… дней), сколько бы раз ни прошёл крон.
 */
export function staleReminderKey(organizationId: string, startedAt: Date, now: Date): string | null {
  const days = Math.floor((now.getTime() - startedAt.getTime()) / DAY_MS);
  if (days < MAINTENANCE_STALE_DAYS) return null;
  const week = Math.floor(days / MAINTENANCE_STALE_DAYS);
  return `maintenance-stale:${organizationId}:${startedAt.toISOString().slice(0, 10)}:${week}`;
}

/**
 * Кто экран не видит: ROOT (и под «Войти как»), партнёр в кабинете клиента —
 * это те, кто как раз и настраивает аккаунт.
 */
export function bypassesMaintenance(user: {
  isRoot?: boolean | null;
  actingAsOrganizationId?: string | null;
  partnerAccess?: unknown;
}): boolean {
  return user.isRoot === true || Boolean(user.actingAsOrganizationId) || Boolean(user.partnerAccess);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

/**
 * Тело HTML-страницы QR-журнала (`/journal-fill`) — та же надпись без React.
 * «Перезвоните мне» — обычная форма: страница QR-журнала живёт без скриптов.
 */
export function renderMaintenanceHtml(
  personName: string | null | undefined,
  view?: Pick<MaintenanceView, "organizationId" | "message" | "manager"> | null,
): string {
  const copy = maintenanceCopy(personName, view?.message);
  const phones = MAINTENANCE_PHONES.map(
    (phone) =>
      `<a href="tel:${escapeHtml(phone.tel)}" style="display:block;margin-top:8px;font-size:22px;font-weight:600;color:#3848c7;text-decoration:none">${escapeHtml(phone.display)}</a>`,
  ).join("");
  const manager = view?.manager
    ? `<p style="margin:16px 0 0;font-size:14px;color:#3c4053">Ваш менеджер — <b>${escapeHtml(view.manager.name)}</b>${
        view.manager.phone
          ? `<br><a href="tel:${escapeHtml(telHref(view.manager.phone))}" style="font-size:18px;font-weight:600;color:#3848c7;text-decoration:none">${escapeHtml(view.manager.phone)}</a>`
          : ""
      }</p>`
    : "";
  const callback = view
    ? `<form method="post" action="/api/maintenance/callback" style="margin:20px 0 0;padding-top:16px;border-top:1px solid #eef0f6">
<input type="hidden" name="organizationId" value="${escapeHtml(view.organizationId)}">
<input type="hidden" name="channel" value="qr">
<div style="font-size:14px;color:#6f7282">Не дозвонились? Оставьте номер — перезвоним сами:</div>
<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="+7 900 000-00-00" style="box-sizing:border-box;width:100%;margin-top:8px;height:48px;border:1px solid #dcdfed;border-radius:14px;padding:0 14px;font-size:17px">
<button type="submit" style="width:100%;margin-top:8px;height:48px;border:0;border-radius:14px;background:#5566f6;color:#fff;font-size:16px;font-weight:600">Перезвоните мне</button>
</form>`
    : "";
  return `<div data-testid="maintenance-screen" style="border:1px solid #ececf4;border-radius:24px;background:#fff;padding:24px;text-align:center">
<div style="font-size:40px;line-height:1" aria-hidden="true">🛠️</div>
<h2 style="margin:12px 0 0;font-size:21px;font-weight:600;color:#0b1024">${escapeHtml(copy.greeting)}</h2>
<p style="margin:10px 0 0;font-size:16px;line-height:1.55;color:#3c4053;white-space:pre-line">${escapeHtml(copy.lead)}</p>
<p style="margin:14px 0 0;font-size:14px;line-height:1.55;color:#6f7282">${escapeHtml(copy.note)}</p>
${phones}
${manager}
${callback}
</div>`;
}
