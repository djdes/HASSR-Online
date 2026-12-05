import { pluralRu } from "@/lib/plural-ru";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

import type { ProposalContent } from "./content";
import type { ProposalIndividual } from "./individual";
import { formatProposalRub } from "./price";

/**
 * Главное о КП одной сводкой (2026-12-05): тариф, цена, пробный период и срок
 * цен — для письма с КП и превью ссылки. Цены — те же, что в листе: месяц при
 * оплате за год (со скидкой, если она есть) или индивидуальные цены сети.
 */
export type ProposalSummary = {
  planName: string;
  /** «2 490 ₽ в месяц за точку при оплате за год» / «от 1 490 ₽ до 1 990 ₽ за объект в месяц при оплате за год». */
  price: string;
  /** «14 дней — бесплатно и без карты». */
  trial: string;
  /** «Цены действуют до 31 декабря 2026 г.»; null — без срока. */
  validUntil: string | null;
};

export function proposalTrialLine(): string {
  return `${TRIAL_DAYS} ${pluralRu(TRIAL_DAYS, "день", "дня", "дней")} — бесплатно и без карты`;
}

function individualPrice(individual: ProposalIndividual): string {
  const prices = individual.tiers.map((tier) => tier.priceRub);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const cycle = individual.cycle === "year" ? "при оплате за год" : "при оплате помесячно";
  const amount = min === max ? formatProposalRub(min) : `от ${formatProposalRub(min)} до ${formatProposalRub(max)}`;
  return `${amount} за объект в месяц ${cycle}`;
}

export function proposalSummary(content: ProposalContent, individual: ProposalIndividual | null): ProposalSummary {
  const { design } = content;
  return {
    planName: design.planName,
    price:
      individual && individual.tiers.length > 0
        ? individualPrice(individual)
        : `${design.price.year.monthly} в месяц за точку при оплате за год`,
    trial: proposalTrialLine(),
    validUntil: design.price.validUntil,
  };
}
