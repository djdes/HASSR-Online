/**
 * Проверка пути «лист не помещается» на настоящем рендере (доказательство AC4):
 *   node --import tsx .agent/tasks/kp-individual-pricing-2026-12-04/overflow-check.ts
 * Тексты на пределах окна, но из широких прописных букв без пробелов — такого листа
 * A4 не вмещает: рендер должен бросить ProposalOverflowError (API отвечает 422).
 * Для сравнения — те же пределы обычным текстом помещаются на один лист.
 */
import { buildProposalContent } from "@/lib/proposal/content";
import { ABOUT_MAX, INCLUDED_ITEM_MAX, INCLUDED_MAX_ITEMS } from "@/lib/proposal/individual";
import { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError, renderProposalPdfDocument } from "@/lib/proposal/pdf";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";

const WORDS = "журналы документы задачи сотрудники руководитель проверка температура уборка оборудование договор протокол".split(" ");
function words(length: number, seed = 0): string {
  let out = "";
  for (let i = seed; out.length < length; i += 1) out += `${out ? " " : ""}${WORDS[i % WORDS.length]}`;
  return out.slice(0, length).trimEnd();
}
const wide = (length: number) => "Ш".repeat(length);
const tiers = [1, 50, 100, 150, 200, 250].map((from, i) => ({ from, priceRub: 2299 - i * 200 }));
const base: ProposalVars = { sphere: "restaurant", companyName: "ООО «БФС»", plan: "premium", extras: { ppk: true, equipment: true }, individual: { cycle: "month", tiers } };
const cases: Record<string, ProposalVars> = {
  "limits, plain words": { ...base, about: words(ABOUT_MAX, 2), included: Array.from({ length: INCLUDED_MAX_ITEMS }, (_, i) => words(INCLUDED_ITEM_MAX, i)) },
  "limits, wide capitals": { ...base, about: wide(ABOUT_MAX), included: Array.from({ length: INCLUDED_MAX_ITEMS }, () => wide(INCLUDED_ITEM_MAX)) },
};
let failed = false;
for (const [name, vars] of Object.entries(cases)) {
  try {
    const render = renderProposalPdfDocument(buildProposalContent(vars, sampleProposalContext()));
    console.log(`${name}: pages=${render.pages} scale=${render.scale.toFixed(2)}`);
    if (name.includes("wide")) failed = true;
  } catch (error) {
    const typed = error instanceof ProposalOverflowError;
    console.log(`${name}: ${typed ? "ProposalOverflowError" : "OTHER ERROR"} — ${(error as Error).message}`);
    if (!typed || (error as Error).message !== PROPOSAL_OVERFLOW_MESSAGE || !name.includes("wide")) failed = true;
  }
}
console.log(failed ? "RESULT: FAIL" : "RESULT: OK — plain limits fit one page, an impossible page raises ProposalOverflowError");
process.exit(failed ? 1 : 0);
