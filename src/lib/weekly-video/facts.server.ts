import { DEFAULT_PLAN_RATES, TRIAL_DAYS, type PaidTier } from "@/lib/tariff-plans";

import type { VideoFacts } from "./script";

/**
 * Факты для сценария видео: срок пробного периода и цены из кода, краткие
 * возможности продукта. Без сети и БД — ИИ получает только эти строки.
 */

export const VIDEO_SITE_URL = "https://wesetup.ru";

const PLAN_NAMES: Record<PaidTier, string> = { standard: "Стандарт", premium: "Премиум", vip: "ВИП" };

const FEATURES = [
  "Электронные журналы СанПиН и ХАССП: запись с именем сотрудника и временем",
  "Журналы за период выгружаются в PDF для проверки",
  "Автозаполнение рутинных записей, сотрудник правит только исключения",
  "QR-коды на оборудовании: запись с телефона без поиска тетрадки",
  "Датчики температуры передают данные в журнал, при выходе за норму приходит уведомление",
  "Уведомления сотрудникам и руководителю в Telegram и MAX",
];

const rub = (value: number) => `${value.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽`;

export async function collectVideoFacts(): Promise<VideoFacts> {
  return {
    trialDays: TRIAL_DAYS,
    siteUrl: VIDEO_SITE_URL,
    plans: (Object.keys(PLAN_NAMES) as PaidTier[]).map((tier) => ({
      name: PLAN_NAMES[tier],
      price: `${rub(DEFAULT_PLAN_RATES[tier].month)} в месяц при помесячной оплате, ${rub(DEFAULT_PLAN_RATES[tier].year)} в месяц при оплате за год`,
    })),
    features: FEATURES,
  };
}
