/**
 * Рендер КП для доказательств задачи (PDF → PNG через pdftoppm):
 *   node --import tsx .agent/tasks/kp-individual-pricing-2026-12-04/render-kp.ts <папка>
 *   pdftoppm -png -r 110 -singlefile <папка>/owner-premium.pdf <папка>/owner-premium
 * Случай владельца (сеть, «Премиум», 4 строки цен), «Стандарт» и худший случай на пределах полей окна.
 */
import { writeFileSync } from "node:fs";
import { buildProposalContent } from "@/lib/proposal/content";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { renderProposalPdfDocument } from "@/lib/proposal/pdf";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";
const WORDS = "журналы документы задачи сотрудники руководитель проверка температура уборка оборудование договор протокол".split(" ");
function filler(length: number, seed = 0): string {
  let out = "";
  for (let i = seed; out.length < length; i += 1) out += `${out ? " " : ""}${WORDS[i % WORDS.length]}`;
  out = out.slice(0, length);
  return out.endsWith(" ") ? `${out.slice(0, -1)}я` : out;
}
const dir = process.argv[2];
const cases: Record<string, ProposalVars> = {
  "owner-premium": { sphere: "restaurant", companyName: "ООО «БФС»", addressee: "Генеральному директору Куликовой Виктории Викторовне", plan: "premium", extras: { ppk: true, equipment: true }, individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS] } },
  "owner-standard": { sphere: "restaurant", companyName: "ООО «БФС»", addressee: "Генеральному директору Куликовой Виктории Викторовне", plan: "standard", extras: { ppk: true, equipment: false }, individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS].map((t) => ({ ...t, priceRub: t.priceRub - 800 })) } },
  "worst-premium": { sphere: "restaurant", companyName: "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80), addressee: "Исполнительному директору сети ресторанов Константинопольской Виктории Александровне", plan: "premium", extras: { ppk: true, equipment: true }, individual: { cycle: "year", tiers: [1, 9000, 9100, 9200, 9300, 9999].map((from, i) => ({ from, priceRub: 990 - i * 100 })) }, about: filler(400, 3), included: Array.from({ length: 7 }, (_, i) => filler(160, i)) },
};
for (const [name, vars] of Object.entries(cases)) {
  const r = renderProposalPdfDocument(buildProposalContent(vars, sampleProposalContext()));
  writeFileSync(`${dir}/${name}.pdf`, r.buffer);
  console.log(name, "pages", r.pages, "scale", r.scale, "strikes", r.bounds.filter((b) => b.what === "price-strike").length);
}
