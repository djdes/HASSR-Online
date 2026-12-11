import { TRIAL_DAYS } from "@/lib/tariff-plans";
import { readPlanPricing } from "@/lib/tariffs";

import { videoPlansFrom } from "./facts";
import type { VideoFacts } from "./script";

/**
 * Факты для сценария видео: срок пробного периода из кода, цены как на сайте
 * (БД, правятся в /root/tariffs; при сбое БД readPlanPricing отдаёт цены по умолчанию),
 * краткие возможности продукта. ИИ получает только эти строки.
 */

export const VIDEO_SITE_URL = "https://wesetup.ru";

const FEATURES = [
  "Электронные журналы СанПиН и ХАССП: запись с именем сотрудника и временем",
  "Журналы за период выгружаются в PDF для проверки",
  "Автозаполнение рутинных записей, сотрудник правит только исключения",
  "QR-коды на оборудовании: запись с телефона без поиска тетрадки",
  "Датчики температуры передают данные в журнал, при выходе за норму приходит уведомление",
  "Уведомления сотрудникам и руководителю в Telegram и MAX",
];

export async function collectVideoFacts(): Promise<VideoFacts> {
  return {
    trialDays: TRIAL_DAYS,
    siteUrl: VIDEO_SITE_URL,
    plans: videoPlansFrom(await readPlanPricing()),
    features: FEATURES,
  };
}
