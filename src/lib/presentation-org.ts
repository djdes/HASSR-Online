/**
 * Пустая организация для показов «как всё заполнить с нуля» (владелец,
 * 2026-12-10): «ООО «Демо»», вход demo@wesetup.ru. Сначала была test@wesetup.ru,
 * но этот адрес на проде уже занят (аккаунт 2026-09), и владелец выбрал
 * demo@. Организация не настоящая:
 * без ИНН, должностей, сотрудников и записей — как сразу после регистрации.
 *
 * Создаёт её однократный шаг деплоя `prisma/seed-demo-org-2026-12.ts`, там
 * же название организации. Здесь — только данные (модуль чистый, его
 * проверяет тест).
 *
 * Пароль в репозиторий не кладём: только его bcrypt-хеш (cost 12, как при
 * регистрации). Сменить пароль можно в кабинете — шаг деплоя второй раз
 * организацию не трогает.
 */

import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";

export const PRESENTATION_ORG_ONCE_KEY = "once:demo-org:v1";
export const PRESENTATION_ORG_EMAIL = "demo@wesetup.ru";
export const PRESENTATION_ORG_SPHERE = "restaurant";
export const PRESENTATION_ORG_USER_NAME = "Руководитель";
export const PRESENTATION_ORG_PASSWORD_HASH = "$2b$12$B5bSB4mYx4HYXMFiheHxGeMIVgYH/1lpuL4idGMQnqJmHIXFrgO42";
/**
 * Тариф показа — старший, «ВИП», оплачен на год (владелец, 2026-12-10: «тариф
 * вип максимальный на год»): до 10.12.2027 23:59:59 МСК. Точек — одна: «ВИП» и
 * так старший тариф, а 500 точек добавили бы в выручку на сводке ROOT
 * (org-metrics считает planPoints) миллионы рублей, которых нет.
 */
export const PRESENTATION_ORG_PLAN = "vip";
export const PRESENTATION_ORG_PLAN_CYCLE = "year";
export const PRESENTATION_ORG_PLAN_END = new Date("2027-12-10T20:59:59.000Z");
/** Однократный шаг, переводящий уже созданную «ООО «Демо»» на этот тариф. */
export const PRESENTATION_ORG_VIP_YEAR_ONCE_KEY = "once:demo-org-vip-year:v1";

/** Данные `organization.create` — как у регистрации через /register. */
export function presentationOrganizationData(name: string) {
  return {
    locale: "ru",
    name,
    type: PRESENTATION_ORG_SPHERE,
    inn: null,
    subscriptionPlan: PRESENTATION_ORG_PLAN,
    subscriptionEnd: PRESENTATION_ORG_PLAN_END,
    disabledJournalCodes: [...DEFAULT_OFF_JOURNAL_CODES],
  };
}

/** Тариф показа: что пишем в аккаунт и в организацию «ООО «Демо»». */
export function presentationPlanData() {
  return {
    account: {
      subscriptionPlan: PRESENTATION_ORG_PLAN,
      subscriptionEnd: PRESENTATION_ORG_PLAN_END,
      planCycle: PRESENTATION_ORG_PLAN_CYCLE,
    },
    organization: {
      subscriptionPlan: PRESENTATION_ORG_PLAN,
      subscriptionEnd: PRESENTATION_ORG_PLAN_END,
    },
  };
}

/** Данные `user.create`: руководитель, почта подтверждена, доступы по-новому. */
export function presentationUserData(organizationId: string, now: Date) {
  return {
    email: PRESENTATION_ORG_EMAIL,
    name: PRESENTATION_ORG_USER_NAME,
    passwordHash: PRESENTATION_ORG_PASSWORD_HASH,
    role: "manager",
    organizationId,
    locale: "ru",
    journalAccessMigrated: true,
    emailVerifiedAt: now,
  };
}
