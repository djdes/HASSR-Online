import type { PlanPricing } from "@/lib/tariffs";
import type { PaidTier } from "@/lib/tariff-plans";

import type { VideoFacts } from "./script";

const PLAN_NAMES: Record<PaidTier, string> = { standard: "Стандарт", premium: "Премиум", vip: "ВИП" };
const TIERS: PaidTier[] = ["standard", "premium", "vip"];

const rub = (value: number) => `${new Intl.NumberFormat("ru-RU").format(value).replace(/\u00a0/g, " ")} ₽`;

/** Тарифы для сценария из цен сайта: только доступные периоды, недоступный тариф исключается. */
export function videoPlansFrom(pricing: Pick<PlanPricing, "rates" | "available">): VideoFacts["plans"] {
  const plans: VideoFacts["plans"] = [];
  for (const tier of TIERS) {
    const parts: string[] = [];
    if (pricing.available[tier].month) parts.push(`${rub(pricing.rates[tier].month)} в месяц при помесячной оплате`);
    if (pricing.available[tier].year) parts.push(`${rub(pricing.rates[tier].year)} в месяц при оплате за год`);
    if (parts.length) plans.push({ name: PLAN_NAMES[tier], price: parts.join(", ") });
  }
  return plans;
}
