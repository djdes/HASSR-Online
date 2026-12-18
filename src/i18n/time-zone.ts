/**
 * Часовой пояс next-intl по умолчанию. Без него next-intl в dev пишет
 * ENVIRONMENT_FALLBACK, а даты на сервере и в браузере могут разойтись.
 * Страницы с часовым поясом организации передают свой.
 */
export const DEFAULT_INTL_TIME_ZONE = "Europe/Moscow";
