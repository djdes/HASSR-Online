import type { ProposalLayout } from "./types";

/**
 * Варианты листа КП в порядке выпадающего списка окна «КП для …»
 * (2026-12-05). Модуль без зависимостей — его читает и клиентское окно.
 */
export const PROPOSAL_LAYOUTS = ["detailed", "short", "faq", "letter"] as const satisfies readonly ProposalLayout[];

const LAYOUT_SET = new Set<string>(PROPOSAL_LAYOUTS);

export function isProposalLayout(value: unknown): value is ProposalLayout {
  return typeof value === "string" && LAYOUT_SET.has(value);
}
