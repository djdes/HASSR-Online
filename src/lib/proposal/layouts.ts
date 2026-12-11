import type { ProposalLayout } from "./types";

/**
 * Варианты листа КП в порядке выпадающего списка окна «КП для …»
 * (2026-12-05). Модуль без зависимостей — его читает и клиентское окно.
 */
export const PROPOSAL_LAYOUTS = ["detailed", "short", "faq", "letter", "full", "brief", "cold", "email", "full2"] as const satisfies readonly ProposalLayout[];

const LAYOUT_SET = new Set<string>(PROPOSAL_LAYOUTS);

/** «Подробная», «Краткое», «Холодная рассылка» (2026-12-10), «Email» (2026-12-11): бланк СЕТАП, свои «Дополнительные услуги» текстом. */
export const SETUP_LAYOUTS: ReadonlySet<ProposalLayout> = new Set<ProposalLayout>(["full", "brief", "cold", "email", "full2"]);

export function isProposalLayout(value: unknown): value is ProposalLayout {
  return typeof value === "string" && LAYOUT_SET.has(value);
}
