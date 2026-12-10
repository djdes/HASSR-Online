/**
 * «Перезвонить по КП» (2026-12-10): клиент открыл КП, прошло
 * `PROPOSAL_FOLLOWUP_DAYS` дня, а он не принял предложение и не написал —
 * отправителю КП ставится задача CRM. Ключ задачи — по ссылке: одна задача на
 * КП, сколько бы раз ни прошёл крон. Модуль без базы — правила для крона и тестов.
 */

export const PROPOSAL_FOLLOWUP_DAYS = 3;
/** Старше — не догоняем: открытия до запуска напоминаний и давние КП. */
export const PROPOSAL_FOLLOWUP_WINDOW_DAYS = 14;

export const PROPOSAL_FOLLOWUP_KEY = (linkId: string) => `kp:followup:${linkId}`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Окно первых открытий, по которым пора звонить: [now − 14 дн., now − 3 дн.]. */
export function proposalFollowupWindow(now: Date): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - PROPOSAL_FOLLOWUP_WINDOW_DAYS * DAY_MS),
    to: new Date(now.getTime() - PROPOSAL_FOLLOWUP_DAYS * DAY_MS),
  };
}

export type FollowupCandidate = {
  firstOpenedAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  /** После этого КП клиенту ушло новое. */
  newerProposal: boolean;
  /** Клиент писал или звонил после первого открытия (входящие в ленте CRM). */
  repliedAfterOpen: boolean;
  /** Клиент оплатил после отправки КП. */
  paidAfterSend: boolean;
};

/** Ставить ли задачу «Перезвонить по КП». */
export function needsProposalFollowup(candidate: FollowupCandidate, now: Date): boolean {
  if (candidate.acceptedAt || candidate.revokedAt) return false;
  if (candidate.newerProposal || candidate.repliedAfterOpen || candidate.paidAfterSend) return false;
  const window = proposalFollowupWindow(now);
  return candidate.firstOpenedAt <= window.to && candidate.firstOpenedAt >= window.from;
}
