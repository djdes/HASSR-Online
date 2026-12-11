import type { OrgSphere } from "@/lib/org-profile";

import type { ProposalIndividual } from "./individual";

/**
 * Коммерческое предложение (КП) — входные данные. Интерфейс заморожен
 * спекой задачи proposal-kp (2026-09-29): им пользуются рассылка
 * (`src/lib/mailing`) и ROOT-генератор `/root/proposals`.
 *
 * Модуль без базы и без сервера: типы читает и клиентский компонент ROOT.
 */

/** Промокод, который КП показывает и зашивает в QR. */
export type ProposalPromo = {
  code: string;
  kind: "percent" | "fixed";
  /** Процент (1–100) или рубли. */
  value: number;
  /** «Скидка навсегда» — привязывается к аккаунту при первой оплате. */
  lifetime: boolean;
  /** До какого момента код действует; null — без срока. */
  endsAt: Date | null;
};

export type ProposalSender = {
  name: string;
  /** Должность — строка под именем в подписи КП: «Менеджер по работе с клиентами». */
  position?: string | null;
  phone?: string | null;
  email?: string | null;
  /** «@username», «username» или ссылка t.me. */
  telegram?: string | null;
};

export type ProposalVars = {
  /** Значение из ORG_SPHERES (src/lib/org-profile.ts). */
  sphere: OrgSphere;
  /** «Кафе «Ромашка»». */
  companyName?: string | null;
  /** «Анна Сергеевна». */
  recipientName?: string | null;
  /** Нет — предложение без скидки. */
  promo?: ProposalPromo | null;
  /** Нет — по умолчанию (`proposalCtaUrl`). */
  ctaUrl?: string | null;
  /** Нет — отправитель по умолчанию из настройки ROOT (`PlatformSetting` `proposal.sender`). */
  sender?: ProposalSender | null;
  /** Тариф в таблице стоимости; по умолчанию «Стандарт». */
  plan?: ProposalPlan | null;
  /** Строка адресата в дательном падеже: «Генеральному директору Куликовой Виктории Викторовне». */
  addressee?: string | null;
  /** Приветствие: «Уважаемая Виктория Викторовна!»; нет — по `recipientName` или «Добрый день!». */
  greeting?: string | null;
  /** Строки «Дополнительно» в таблице стоимости; по умолчанию все включены. */
  extras?: ProposalExtras | null;
  /** Индивидуальные цены по количеству объектов (окно «КП для …», 2026-12-04); промокод и акция с ними не применяются. */
  individual?: ProposalIndividual | null;
  /** Вступление «О сервисе» под обращением; нет — текст по сфере (`proposalAboutDefault`). */
  about?: string | null;
  /** «Что входит в «Премиум»» — свои пункты; нет — список владельца (`PREMIUM_INCLUDED_DEFAULT`). */
  included?: string[] | null;
  /** «Цены действуют до …» — `ГГГГ-ММ-ДД`; нет — без срока. */
  validUntil?: string | null;
  /** Вариант листа (окно «КП для …», 2026-12-05); нет — «Подробно», как раньше. */
  layout?: ProposalLayout | null;
  /**
   * Телефон в шапке, подвале и подписи КП (окно «КП для …», 2026-12-10):
   * партнёра клиента или отдельный номер; нет — телефоны компании, как на сайте.
   */
  phone?: string | null;
  /** Пункт и бонус «заморозка» на лето в листах СЕТАП (окно «КП для …», 2026-12-11); false — без них. */
  freeze?: boolean | null;
};

/**
 * Вариант листа КП: «Подробно» (таблицы, как раньше), «Коротко» (одна цена
 * и главное), «Вопросы и ответы», «Письмо» (деловое письмо от отправителя);
 * в стиле «Письма» на бланке с полным наименованием (2026-12-10):
 * «Подробная» (два листа), «Краткое» (лист), «Холодная рассылка».
 */
export type ProposalLayout = "detailed" | "short" | "faq" | "letter" | "full" | "brief" | "cold" | "email" | "full2";

/** Тариф в КП. */
export type ProposalPlan = "standard" | "premium" | "vip";

/** «Дополнительно» в таблице стоимости: ППК под заведение и датчики с установкой («Премиум»). */
export type ProposalExtras = { ppk?: boolean; equipment?: boolean };

export type ProposalEmailOptions = {
  /** Ссылка «Открыть в браузере». Не передан — своя подписанная ссылка; null — без ссылки. */
  webUrl?: string | null;
  /** Ссылка отписки (рассылка). Не оборачивается `trackUrl`. */
  unsubscribeUrl?: string | null;
  /** Обёртка ссылок для учёта кликов — ко всем ссылкам письма, кроме отписки. */
  trackUrl?: (url: string) => string;
};

export type RenderedProposalEmail = {
  subject: string;
  preheader: string;
  html: string;
  text: string;
};
