/**
 * Пустая организация для показов «как всё заполнить с нуля» (владелец,
 * 2026-12-10): тестовое ООО, вход test@wesetup.ru. Организация не настоящая:
 * без ИНН, должностей, сотрудников и записей — как сразу после регистрации.
 *
 * Создаёт её однократный шаг деплоя `prisma/seed-test-org-2026-12.ts`, там
 * же название организации: в `src` литералов с названием тестового ООО нет
 * (их ловит journal-responsibles-org.smoke.test.ts — подставные названия). Здесь —
 * только данные (модуль чистый, его проверяет тест).
 *
 * Пароль в репозиторий не кладём: только его bcrypt-хеш (cost 12, как при
 * регистрации). Сменить пароль можно в кабинете — шаг деплоя второй раз
 * организацию не трогает.
 */

import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";

export const PRESENTATION_ORG_ONCE_KEY = "once:test-org:v1";
export const PRESENTATION_ORG_EMAIL = "test@wesetup.ru";
export const PRESENTATION_ORG_SPHERE = "restaurant";
export const PRESENTATION_ORG_USER_NAME = "Тестовый руководитель";
export const PRESENTATION_ORG_PASSWORD_HASH = "$2b$12$STXoT6bSBzt./QBJw4JmpOyCptnlHDylwFUWGR9qc7oW.XmHTw0xm";
/** Все возможности на показе: тариф VIP, оплачен до конца 2036 года (МСК). */
export const PRESENTATION_ORG_PLAN = "vip";
export const PRESENTATION_ORG_PLAN_END = new Date("2036-12-31T20:59:59.000Z");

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
