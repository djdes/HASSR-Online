import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { standardFontsDir, workerFileUrl } from "@/lib/journal-preview/render";
import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";

import { buildProposalContent } from "./content";
import { renderProposalPdfDocument } from "./pdf";
import { renderFaqPdf } from "./pdf-faq";
import { renderLetterPdf } from "./pdf-letter";
import { renderShortPdf } from "./pdf-short";
import { MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W, type ProposalPdfRender } from "./pdf-sheet";
import { SAMPLE_PROMO_UNTIL, sampleProposalContext } from "./sample";
import type { ProposalLayout, ProposalVars } from "./types";

/**
 * Листы «Коротко», «Вопросы и ответы», «Письмо» (2026-12-05): всегда один
 * лист A4, ничего за полями, QR не мельче 15 мм, поток текста не заходит в
 * нижнюю зону (призыв, подпись, QR) — на всех сферах с длинным названием и
 * промокодом со сроком и в худшем случае окна «КП для …».
 */

const EPS = 0.01;
const LONG_NAME = "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80);
const LONG_ADDRESSEE = (
  "Генеральному директору и руководителям всех производственных площадок сети столовых при заводах и фабриках " +
  "области, заведующим складами и технологам, отвечающим за качество продукции, Куликовой Виктории Викторовне"
).slice(0, 200);
const LONG_GREETING = "Уважаемая Виктория Викторовна и уважаемые коллеги из всех филиалов, бухгалтерии, отдела качества и производственных цехов!".slice(0, 120);
/** Шесть строк цен с длинными числами — проверка ширины плиток и цены. */
const WIDE_TIERS = [
  { from: 1, priceRub: 999_999 },
  { from: 100, priceRub: 899_999 },
  { from: 1000, priceRub: 799_999 },
  { from: 2500, priceRub: 699_999 },
  { from: 5000, priceRub: 599_999 },
  { from: 9999, priceRub: 499_999 },
];
const SPHERES = ORG_SPHERES.map((item) => item.value as OrgSphere);
const plain = (value: string) => value.replace(/\s+/g, " ");

function regularVars(sphere: OrgSphere): ProposalVars {
  return {
    sphere,
    plan: "standard",
    companyName: LONG_NAME,
    recipientName: "Анна Сергеевна",
    promo: SAMPLE_PROMO_UNTIL,
    extras: { ppk: true, equipment: true },
  };
}

function worstVars(sphere: OrgSphere): ProposalVars {
  return {
    sphere,
    plan: "premium",
    companyName: LONG_NAME,
    addressee: LONG_ADDRESSEE,
    greeting: LONG_GREETING,
    individual: { cycle: "month", tiers: WIDE_TIERS, objects: 120 },
    validUntil: "2026-12-31",
    extras: { ppk: true, equipment: true },
  };
}

/** Один лист, всё внутри полей, QR не мельче 15 мм с модулем от 0,5 мм, настоящий PDF. */
function assertSheetPage(render: ProposalPdfRender, label: string) {
  assert.equal(render.pages, 1, `${label}: страниц ${render.pages}`);
  for (const box of render.bounds) {
    assert.ok(box.x0 >= MARGIN_X - EPS && box.x1 <= PAGE_W - MARGIN_X + EPS, `${label}: ${box.what} за левым/правым полем (${box.x0.toFixed(1)}–${box.x1.toFixed(1)})`);
    assert.ok(box.y0 >= MARGIN_TOP - EPS && box.y1 <= PAGE_H - MARGIN_BOTTOM + EPS, `${label}: ${box.what} за верхним/нижним полем (${box.y0.toFixed(1)}–${box.y1.toFixed(1)})`);
  }
  assert.ok(render.qr.box.x1 - render.qr.box.x0 >= 15 - EPS, `${label}: QR мельче 15 мм`);
  assert.ok(render.qr.module >= 0.5 - EPS, `${label}: модуль QR ${render.qr.module.toFixed(2)} мм`);
  assert.equal(render.buffer.subarray(0, 5).toString("latin1"), "%PDF-");
}

/** Поток (рамки `flow-*`) кончается выше нижней зоны. */
function assertZone(render: ProposalPdfRender, label: string) {
  const zone = render.bounds.find((box) => box.what === "zone");
  assert.ok(zone, `${label}: нет нижней зоны`);
  const flow = render.bounds.filter((box) => box.what.startsWith("flow-"));
  assert.ok(flow.length > 0, `${label}: нет потока`);
  for (const box of flow) assert.ok(box.y1 <= zone.y0 + EPS, `${label}: ${box.what} заходит в нижнюю зону (${box.y1.toFixed(1)} > ${zone.y0.toFixed(1)})`);
}

async function pdfText(bytes: Buffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerFileUrl();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), disableWorker: true, isEvalSupported: false, useSystemFonts: false, standardFontDataUrl: standardFontsDir() } as Parameters<typeof pdfjs.getDocument>[0]);
  try {
    const pdf = await task.promise;
    const parts: string[] = [];
    for (let page = 1; page <= pdf.numPages; page += 1) {
      const content = await (await pdf.getPage(page)).getTextContent();
      for (const item of content.items) if ("str" in item) parts.push(item.str);
    }
    return plain(parts.join(" "));
  } finally {
    await task.destroy();
  }
}

const contentOf = (layout: ProposalLayout, vars: ProposalVars) => buildProposalContent({ ...vars, layout }, sampleProposalContext());
const shortContent = (vars: ProposalVars) => contentOf("short", vars);

describe("КП «Коротко» — PDF", () => {
  it("все сферы: длинное название, промокод со сроком, обе доп. услуги — один лист, поток выше нижней зоны", () => {
    for (const sphere of SPHERES) {
      const content = shortContent(regularVars(sphere));
      const render = renderShortPdf(content);
      assertSheetPage(render, `short/${sphere}`);
      assertZone(render, `short/${sphere}`);
      assert.equal(render.qr.url, content.design.contact.qrUrl);
    }
  });

  it("худший случай окна: «Премиум», 6 строк цен, 120 объектов, срок, доп. услуги, длинные адресат и обращение", () => {
    for (const sphere of SPHERES) {
      const content = shortContent(worstVars(sphere));
      const render = renderShortPdf(content);
      assertSheetPage(render, `short-worst/${sphere}`);
      assertZone(render, `short-worst/${sphere}`);
      assert.equal(render.qr.url, content.design.contact.qrUrl);
    }
  });

  it("в тексте листа — заголовок, цена и пробный период", async () => {
    const content = shortContent(regularVars("restaurant"));
    assert.equal(content.sheet?.kind, "short");
    const text = await pdfText(renderShortPdf(content).buffer);
    assert.ok(text.includes("Журналы ХАССП и СанПиН"), text.slice(0, 300));
    assert.ok(text.includes(plain(content.sheet.price.amount)), `нет цены ${content.sheet.price.amount}`);
    assert.ok(text.includes("Попробуйте 14 дней бесплатно"), "нет призыва");
    assert.ok(text.includes(plain(content.design.contact.qrCaption)), "нет подписи QR");
    // Жирное (2026-12-05): слова на месте, звёздочек в листе нет.
    assert.ok(text.includes("руководителю придёт напоминание"), "нет пункта о напоминании");
    assert.ok(!text.includes("**"), "в листе напечатаны «**»");
  });

  it("сфера не про еду — без ХАССП", async () => {
    const content = shortContent(regularVars("beauty"));
    const text = await pdfText(renderShortPdf(content).buffer);
    assert.ok(text.includes("Журналы СанПиН"), text.slice(0, 300));
    // «Ваш электронный ХАССП» — фирменная строка шапки и подвала на всех документах (решение владельца
    // 12.11.2026, как у «Подробно»); в тексте самого листа ХАССП нет.
    assert.equal((text.match(/Ваш электронный ХАССП/g) ?? []).length, 2);
    assert.ok(!text.replaceAll("Ваш электронный ХАССП", "").includes("ХАССП"), "ХАССП на листе салона");
  });

  it("renderProposalPdfDocument рисует «Коротко» тем же листом; не тот вариант — ошибка", () => {
    const content = shortContent(regularVars("cafe"));
    const names = (render: ProposalPdfRender) => render.bounds.map((box) => box.what);
    assert.deepEqual(names(renderProposalPdfDocument(content)), names(renderShortPdf(content)));
    const detailed = buildProposalContent(regularVars("cafe"), sampleProposalContext());
    assert.throws(() => renderShortPdf(detailed), /Коротко/);
  });
});

const VARIANTS = [
  { layout: "faq", name: "Вопросы и ответы", render: renderFaqPdf },
  { layout: "letter", name: "Письмо", render: renderLetterPdf },
] as const;

for (const variant of VARIANTS) {
  describe(`КП «${variant.name}» — PDF`, () => {
    it("все сферы: длинное название, промокод со сроком, обе доп. услуги — один лист, поток выше нижней зоны", () => {
      for (const sphere of SPHERES) {
        const content = contentOf(variant.layout, regularVars(sphere));
        const render = variant.render(content);
        assertSheetPage(render, `${variant.layout}/${sphere}`);
        assertZone(render, `${variant.layout}/${sphere}`);
        assert.equal(render.qr.url, content.design.contact.qrUrl);
      }
    });

    it("худший случай окна: «Премиум», 6 строк цен, 120 объектов, срок, доп. услуги, длинные адресат и обращение", () => {
      for (const sphere of SPHERES) {
        const content = contentOf(variant.layout, worstVars(sphere));
        const render = variant.render(content);
        assertSheetPage(render, `${variant.layout}-worst/${sphere}`);
        assertZone(render, `${variant.layout}-worst/${sphere}`);
        assert.equal(render.qr.url, content.design.contact.qrUrl);
      }
    });

    it("сфера не про еду — без ХАССП, холодильника и 4282", async () => {
      for (const sphere of ["beauty", "fitness"] as const) {
        const text = (await pdfText(variant.render(contentOf(variant.layout, regularVars(sphere))).buffer)).replaceAll("Ваш электронный ХАССП", "");
        for (const word of ["ХАССП", "холодильник", "4282"]) assert.ok(!text.includes(word), `${variant.layout}/${sphere}: «${word}»`);
      }
    });

    it("renderProposalPdfDocument рисует этот вариант тем же листом; не тот вариант — ошибка", () => {
      const content = contentOf(variant.layout, regularVars("cafe"));
      const names = (render: ProposalPdfRender) => render.bounds.map((box) => box.what);
      assert.deepEqual(names(renderProposalPdfDocument(content)), names(variant.render(content)));
      assert.throws(() => variant.render(shortContent(regularVars("cafe"))), new RegExp(variant.name));
    });
  });
}

describe("тексты листов в PDF", () => {
  it("«Вопросы и ответы»: все шесть вопросов и цены таблицы", async () => {
    const content = contentOf("faq", regularVars("restaurant"));
    assert.equal(content.sheet?.kind, "faq");
    const text = await pdfText(renderFaqPdf(content).buffer);
    assert.equal(content.sheet.questions.length, 6);
    for (const { q } of content.sheet.questions) assert.ok(text.includes(plain(q)), `нет вопроса «${q}»`);
    assert.ok(text.includes("прямо разрешает"), "нет ответа о СанПиН");
    assert.ok(!text.includes("**"), "в листе напечатаны «**»");
    assert.ok(text.includes(plain(content.sheet.title)), "нет заголовка");
    const rows = content.sheet.price.table?.rows ?? [];
    assert.equal(rows.length, 2);
    for (const row of rows) for (const price of [row.monthly, row.total]) assert.ok(text.includes(plain(price)), `нет цены ${price}`);
  });

  it("«Письмо»: обращение и первый абзац", async () => {
    const content = contentOf("letter", { ...regularVars("restaurant"), greeting: "Уважаемая Анна Сергеевна!" });
    assert.equal(content.sheet?.kind, "letter");
    const text = await pdfText(renderLetterPdf(content).buffer);
    assert.ok(text.includes("Уважаемая Анна Сергеевна!"), "нет обращения");
    assert.ok(text.includes(plain(content.sheet.paragraphs[0])), `нет абзаца «${content.sheet.paragraphs[0]}»`);
    assert.ok(text.includes("печатаются из сервиса"), "нет третьего абзаца");
    assert.ok(!text.includes("**"), "в листе напечатаны «**»");
    // Главная цена письма — первая строка цены: стоимость при оплате за год.
    assert.ok(text.includes(plain(content.sheet.price[0].text)), `нет цены «${content.sheet.price[0].text}»`);
    assert.ok(text.includes(plain(content.design.price.year.monthly)), `нет цены ${content.design.price.year.monthly}`);
  });

  it("«Письмо», худший случай: адресат справа не наезжает на дату и «Коммерческое предложение»", () => {
    const render = renderLetterPdf(contentOf("letter", worstVars("canteen")));
    const meta = render.bounds.filter((box) => box.what.startsWith("meta-"));
    const address = render.bounds.filter((box) => box.what.startsWith("address-"));
    assert.ok(meta.length >= 2 && address.length > 2, "нет даты, заголовка или адресата");
    const right = Math.max(...meta.map((box) => box.x1));
    for (const box of address) assert.ok(box.x0 >= right + 4 - EPS, `адресат ${box.x0.toFixed(1)} < ${(right + 4).toFixed(1)}`);
  });
});
