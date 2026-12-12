/**
 * «Режим работ» организации (2026-12-12): платформа настраивает аккаунт
 * клиента, и сотрудники вместо кабинета и QR-форм видят одно спокойное
 * сообщение с телефоном. Флаг — `Organization.maintenanceMode`, ставится
 * чекбоксом в карточке клиента в панели платформы.
 *
 * Чистый модуль без БД и React: текст читают и страницы кабинета, и
 * HTML-страница QR-журнала (`/journal-fill`), и тесты.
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

/**
 * Текст экрана. Имя — полное ФИО сотрудника («Муханов Антон Игоревич»):
 * обращаемся по имени и отчеству. Служебные имена-почты (мгновенная
 * регистрация кладёт в имя почту) за имя не считаем.
 */
export function maintenanceCopy(personName: string | null | undefined): MaintenanceCopy {
  const name = (personName ?? "").trim();
  const usable = name && !name.includes("@") ? name : null;
  return {
    greeting: formalGreeting(usable),
    lead: "В данный момент ведётся настройка вашего аккаунта. Скоро всё будет готово — журналы, сотрудники и QR-коды откроются автоматически.",
    note: "Если есть вопросы или нужно срочно — позвоните нам, мы на связи:",
  };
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

/** Тело HTML-страницы QR-журнала (`/journal-fill`) — та же надпись без React. */
export function renderMaintenanceHtml(personName: string | null | undefined): string {
  const copy = maintenanceCopy(personName);
  const phones = MAINTENANCE_PHONES.map(
    (phone) =>
      `<a href="tel:${escapeHtml(phone.tel)}" style="display:block;margin-top:8px;font-size:22px;font-weight:600;color:#3848c7;text-decoration:none">${escapeHtml(phone.display)}</a>`,
  ).join("");
  return `<div data-testid="maintenance-screen" style="border:1px solid #ececf4;border-radius:24px;background:#fff;padding:24px;text-align:center">
<div style="font-size:40px;line-height:1" aria-hidden="true">🛠️</div>
<h2 style="margin:12px 0 0;font-size:21px;font-weight:600;color:#0b1024">${escapeHtml(copy.greeting)}</h2>
<p style="margin:10px 0 0;font-size:16px;line-height:1.55;color:#3c4053">${escapeHtml(copy.lead)}</p>
<p style="margin:14px 0 0;font-size:14px;line-height:1.55;color:#6f7282">${escapeHtml(copy.note)}</p>
${phones}
</div>`;
}
