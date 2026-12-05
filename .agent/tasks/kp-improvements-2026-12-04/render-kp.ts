/**
 * Рендер КП для доказательств задачи (PDF → PNG через pdftoppm):
 *   node --import tsx .agent/tasks/kp-improvements-2026-12-04/render-kp.ts <папка>
 *   pdftoppm -png -r 110 -singlefile <папка>/owner-network.pdf <папка>/owner-network
 * Случай владельца с объектами и сроком цен, одна строка цен, длинные адресат и обращение.
 */
import { writeFileSync } from "node:fs";
import { buildProposalContent } from "@/lib/proposal/content";
import { ABOUT_MAX, DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W, ProposalOverflowError, renderProposalPdfDocument } from "@/lib/proposal/pdf";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";

const WORDS = "журналы документы задачи сотрудники руководитель проверка температура уборка оборудование договор протокол".split(" ");
function words(length: number, seed = 0): string {
  let out = "";
  for (let i = seed; out.length < length; i += 1) out += `${out ? " " : ""}${WORDS[i % WORDS.length]}`;
  return out.slice(0, length).trimEnd();
}
const dir = process.argv[2];
const now = new Date("2026-12-04T10:00:00+03:00");
const owner: ProposalVars = {
  sphere: "restaurant",
  companyName: "ООО «БФС»",
  addressee: "Генеральному директору Куликовой Виктории Викторовне",
  plan: "premium",
  extras: { ppk: true, equipment: true },
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
  validUntil: "2026-12-31",
};
const cases: Record<string, ProposalVars> = {
  "owner-network": owner,
  "single-row": { ...owner, individual: { cycle: "month", tiers: [{ from: 1, priceRub: 1990 }], objects: 3 }, validUntil: undefined },
  "long-header": { ...owner, addressee: words(200, 1), greeting: words(120, 4) },
};
for (const [name, vars] of Object.entries(cases)) {
  const content = buildProposalContent(vars, sampleProposalContext({ now }));
  const r = renderProposalPdfDocument(content);
  writeFileSync(`${dir}/${name}.pdf`, r.buffer);
  const texts = JSON.stringify(content.design);
  console.log(
    name,
    "| pages", r.pages,
    "| individual rows:", content.design.price.individual?.rows.length ?? 0,
    "| network:", content.design.price.network ?? "—",
    "| valid:", content.design.price.validUntil ?? "—",
    "| «зависит от общего количества»:", texts.includes("зависит от общего количества объектов"),
    "| «точк»:", /точк/i.test(texts),
  );
}
// Широкие адресат и обращение без пробелов: на лёгком листе переносятся по буквам и умещаются;
// на листе, заполненном до пределов окна (ВИП, 6 строк, «О сервисе» на максимум), — ProposalOverflowError.
const inside = (r: ReturnType<typeof renderProposalPdfDocument>) =>
  r.bounds.every((b) => b.x0 >= MARGIN_X - 0.01 && b.x1 <= PAGE_W - MARGIN_X + 0.01 && b.y0 >= MARGIN_TOP - 0.01 && b.y1 <= PAGE_H - MARGIN_BOTTOM + 0.01);
const wideHeader = { addressee: "Ш".repeat(200), greeting: "Ш".repeat(120) };
const light = renderProposalPdfDocument(buildProposalContent({ ...owner, ...wideHeader }, sampleProposalContext({ now })));
writeFileSync(`${dir}/wide-header-light-page.pdf`, light.buffer);
console.log("wide header, owner page | pages", light.pages, "| every box inside the margins:", inside(light));
const full: ProposalVars = {
  sphere: "restaurant",
  companyName: "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80),
  plan: "vip",
  extras: { ppk: true, equipment: true },
  individual: { cycle: "year", tiers: [1, 9000, 9100, 9200, 9300, 9999].map((from, i) => ({ from, priceRub: 990 - i * 100 })), objects: 9999 },
  validUntil: "2026-12-31",
  about: words(ABOUT_MAX, 3),
};
try {
  renderProposalPdfDocument(buildProposalContent({ ...full, ...wideHeader }, sampleProposalContext({ now })));
  console.log("wide header, page at the limits: rendered (unexpected)");
} catch (error) {
  console.log("wide header, page at the limits:", error instanceof ProposalOverflowError ? `ProposalOverflowError — ${error.message}` : String(error));
}
