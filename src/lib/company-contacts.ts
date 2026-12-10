/**
 * Контакты WeSetup — как на визитке (владелец, 2026-11-06): основной номер
 * 495, мобильный и почта admin@. Один источник для подвала сайта, реквизитов,
 * окна «Свяжитесь с нами», главной кабинета, визитки и писем.
 *
 * Чистый модуль без БД и React: его читают и серверные, и клиентские файлы.
 */

export type CompanyPhone = { display: string; tel: string };

/** Почта для клиентов, поддержки и документов. */
export const COMPANY_EMAIL = "admin@wesetup.ru";

/** Основной (городской) номер. */
export const COMPANY_PHONE: CompanyPhone = { display: "+7 (495) 109-65-43", tel: "+74951096543" };

/** Мобильный номер. */
export const COMPANY_MOBILE: CompanyPhone = { display: "+7 (925) 305-80-77", tel: "+79253058077" };

/** Telegram поддержки (владелец, 2026-11-07). */
export const COMPANY_TELEGRAM = { handle: "@wesetup_support", url: "https://t.me/wesetup_support" } as const;

/** MAX поддержки — профиль «СЕТАП» (владелец, 2026-11-07). */
export const COMPANY_MAX_URL = "https://max.ru/u/f9LHodD0cOJNp7vXtk_iYua3QOXEZu5ZA1jabvUtyP005bYw8IwuWHOu2Xs";

/** Оба номера в порядке показа: основной, затем мобильный. */
export const COMPANY_PHONES: readonly CompanyPhone[] = [COMPANY_PHONE, COMPANY_MOBILE];

/** Оба номера одной строкой — для писем, КП и договоров: «+7 (495) 109-65-43, +7 (925) 305-80-77». */
export const COMPANY_PHONES_LINE = COMPANY_PHONES.map((phone) => phone.display).join(", ");

/**
 * Название сервиса в письмах, КП, договорах и счетах (владелец, 2026-12-10:
 * «везде СЕТАП, а не WeSetup»). Адреса — сайт wesetup.ru и почты @wesetup.ru —
 * остаются как есть. Латиницей (en/uz) — «SETAP».
 */
export const COMPANY_BRAND = "СЕТАП";
export const COMPANY_BRAND_LATIN = "SETAP";

/** Слоган под знаком — как на бланке КП. */
export const COMPANY_TAGLINE = "Ваш электронный ХАССП";

/** Сайт без протокола — для подписей и подвалов. */
export const COMPANY_SITE = "wesetup.ru";
