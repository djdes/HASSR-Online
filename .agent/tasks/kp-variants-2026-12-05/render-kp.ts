/**
 * Образцы КП по вариантам для доказательств задачи (PDF → PNG через pdftoppm):
 *   node --import tsx .agent/tasks/kp-variants-2026-12-05/render-kp.ts <папка> [short,faq,letter,detailed]
 *   pdftoppm -png -r 110 -singlefile <папка>/short-regular.pdf <папка>/short-regular
 * Случаи: обычное КП кафе («Стандарт», промокод нет), сеть владельца (120 объектов, срок цен),
 * худший случай окна (6 строк цен с длинными числами, длинные адресат и обращение, 80 знаков названия)
 * и салон красоты (сфера не про еду).
 */
import { writeFileSync } from "node:fs";

import { buildProposalContent } from "@/lib/proposal/content";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { renderProposalPdfDocument } from "@/lib/proposal/pdf";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalLayout, ProposalVars } from "@/lib/proposal/types";

const dir = process.argv[2];
if (!dir) throw new Error("usage: render-kp.ts <dir> [layouts]");
const layouts = (process.argv[3] ?? "detailed,short,faq,letter").split(",") as ProposalLayout[];
const ctx = sampleProposalContext({ now: new Date("2026-12-05T12:00:00+03:00") });
const sender = { name: "Петрова Анна Сергеевна", position: "Менеджер по работе с клиентами", phone: "+7 900 000-00-00", email: "anna@example.ru" };

const regular: ProposalVars = {
  sphere: "restaurant",
  companyName: "Кафе «Ромашка»",
  plan: "standard",
  addressee: "Генеральному директору Куликовой Виктории Викторовне",
  greeting: "Уважаемая Виктория Викторовна!",
  extras: { ppk: true, equipment: false },
  sender,
};
const network: ProposalVars = {
  sphere: "restaurant",
  companyName: "ООО «БФС»",
  plan: "premium",
  addressee: "Генеральному директору Волкову Денису Владимировичу",
  greeting: "Уважаемый Денис Владимирович!",
  extras: { ppk: false, equipment: false },
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
  validUntil: "2026-12-31",
  sender,
};
const worst: ProposalVars = {
  sphere: "canteen",
  plan: "premium",
  companyName: "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80),
  addressee: (
    "Генеральному директору и руководителям всех производственных площадок сети столовых при заводах и фабриках " +
    "области, заведующим складами и технологам, отвечающим за качество продукции, Куликовой Виктории Викторовне"
  ).slice(0, 200),
  greeting: "Уважаемая Виктория Викторовна и уважаемые коллеги из всех филиалов, бухгалтерии, отдела качества и производственных цехов!".slice(0, 120),
  individual: {
    cycle: "month",
    tiers: [1, 100, 1000, 2500, 5000, 9999].map((from, index) => ({ from, priceRub: 999_999 - index * 100_000 })),
    objects: 120,
  },
  validUntil: "2026-12-31",
  extras: { ppk: true, equipment: true },
  sender,
};
const salon: ProposalVars = { ...regular, sphere: "beauty", companyName: "Салон «Лаванда»" };

const cases: Record<string, ProposalVars> = { regular, network, worst, salon };
for (const layout of layouts) {
  for (const [name, vars] of Object.entries(cases)) {
    const content = buildProposalContent({ ...vars, layout }, ctx);
    const render = renderProposalPdfDocument(content);
    writeFileSync(`${dir}/${layout}-${name}.pdf`, render.buffer);
    console.log(`${layout}-${name}`, "| pages", render.pages, "| scale", render.scale, "| qr", (render.qr.box.x1 - render.qr.box.x0).toFixed(1), "mm");
  }
}
