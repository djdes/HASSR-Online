import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { standardFontsDir, workerFileUrl } from "@/lib/journal-preview/render";
import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";
import { DEFAULT_PLAN_RATES } from "@/lib/tariff-plans";

import { buildProposalContent } from "./content";
import { DEFAULT_INDIVIDUAL_TIERS } from "./individual";
import { renderProposalPdfDocument } from "./pdf";
import { renderBriefPdf, renderColdPdf, renderFull2Pdf, renderFullPdf } from "./pdf-setup";
import { messageBody, renderSetupEmailHtml } from "./email-setup";
import { MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W, type ProposalPdfRender } from "./pdf-sheet";
import { sampleProposalContext } from "./sample";
import { SETUP_SALES_EMAIL, SETUP_SALES_PHONE, SETUP_TRUST_NOTE, facsimileCaption, guillemets, setupPrices } from "./sheets-setup";
import type { ProposalLayout, ProposalVars } from "./types";

/**
 * КП «Подробная» (два листа), «Краткое», «Холодная рассылка» (2026-12-10):
 * цены плитками с зачёркнутой ценой прайса со стандартной скидкой за
 * количество и разницей в процентах, «Индивидуально согласовано», данные
 * клиента из карточки, бланк с полным наименованием, телефоном и почтой отдела
 * продаж; всё внутри полей на всех сферах и в худшем случае окна.
 */

const EPS = 0.01;
const SPHERES = ORG_SPHERES.map((item) => item.value as OrgSphere);
const plain = (value: string) => value.replace(/\s+/g, " ");
const NB = " ";

const CLIENT: ProposalVars = {
  sphere: "education",
  plan: "standard",
  companyName: 'МАУ "КП "ДК"',
  addressee: "Генеральному директору Гуторовой Марии Сергеевне",
  greeting: "Уважаемая Мария Сергеевна!",
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 18 },
};

const WORST: ProposalVars = {
  sphere: "canteen",
  plan: "premium",
  companyName: "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80),
  addressee: (
    "Генеральному директору и руководителям всех производственных площадок сети столовых при заводах и фабриках " +
    "области, заведующим складами и технологам, отвечающим за качество продукции, Куликовой Виктории Викторовне"
  ).slice(0, 200),
  greeting: "Уважаемая Виктория Викторовна и уважаемые коллеги из всех филиалов, бухгалтерии, отдела качества и производственных цехов!".slice(0, 120),
  individual: {
    cycle: "year",
    tiers: [
      { from: 1, priceRub: 999_999 },
      { from: 100, priceRub: 899_999 },
      { from: 1000, priceRub: 799_999 },
      { from: 2500, priceRub: 699_999 },
      { from: 5000, priceRub: 599_999 },
      { from: 9999, priceRub: 499_999 },
    ],
    objects: 120,
  },
  validUntil: "2026-12-31",
};

const ctx = () =>
  sampleProposalContext({
    rates: DEFAULT_PLAN_RATES,
    requisites: { ...sampleProposalContext().requisites!, head: { post: "Генеральный директор", name: "Волков Денис Владимирович" } },
  });
const contentOf = (layout: ProposalLayout, vars: ProposalVars) => buildProposalContent({ ...vars, layout }, ctx());

const RENDERS = [
  { layout: "full", name: "Подробная", render: renderFullPdf, pages: 2 },
  { layout: "brief", name: "Краткое", render: renderBriefPdf, pages: 1 },
  { layout: "cold", name: "Холодная рассылка", render: renderColdPdf, pages: 1 },
  { layout: "full2", name: "Подробная V2", render: renderFull2Pdf, pages: 2 },
] as const;

function assertInside(render: ProposalPdfRender, pages: number, label: string) {
  assert.equal(render.pages, pages, `${label}: страниц ${render.pages}`);
  for (const box of render.bounds) {
    assert.ok(box.x0 >= MARGIN_X - EPS && box.x1 <= PAGE_W - MARGIN_X + EPS, `${label}: ${box.what} за боковым полем (${box.x0.toFixed(1)}–${box.x1.toFixed(1)})`);
    assert.ok(box.y0 >= MARGIN_TOP - EPS && box.y1 <= PAGE_H - MARGIN_BOTTOM + EPS, `${label}: ${box.what} за верхним/нижним полем (${box.y0.toFixed(1)}–${box.y1.toFixed(1)})`);
  }
  assert.ok(render.qr.box.x1 - render.qr.box.x0 >= 15 - EPS, `${label}: QR мельче 15 мм`);
  assert.ok(render.qr.module >= 0.5 - EPS, `${label}: модуль QR ${render.qr.module.toFixed(2)} мм`);
  assert.equal(render.buffer.subarray(0, 5).toString("latin1"), "%PDF-");
}

/** Поток последнего листа (рамки после последней шапки) — выше нижней зоны с подписью. */
function assertZone(render: ProposalPdfRender, label: string) {
  const lastHead = render.bounds.map((box) => box.what).lastIndexOf("letterhead");
  const page = render.bounds.slice(lastHead);
  const zone = page.find((box) => box.what === "zone");
  assert.ok(zone, `${label}: нет нижней зоны`);
  const flow = page.filter((box) => box.what.startsWith("flow-"));
  assert.ok(flow.length > 0, `${label}: нет потока`);
  for (const box of flow) assert.ok(box.y1 <= zone.y0 + EPS, `${label}: ${box.what} заходит в подпись (${box.y1.toFixed(1)} > ${zone.y0.toFixed(1)})`);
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

describe("КП СЕТАП: цены плитками", () => {
  it("индивидуальные цены владельца помесячно: зачёркнута цена прайса при 150 объектах за год, разница в процентах", () => {
    const content = contentOf("full", CLIENT);
    const prices = setupPrices(content.design, CLIENT.individual ?? null, DEFAULT_PLAN_RATES, CLIENT.companyName ?? null);
    assert.deepEqual(
      prices.tiles.map((tile) => [tile.label, tile.old, tile.percent, tile.price, tile.current]),
      [
        // Зачёркнуто на всех плитках (решение владельца 2026-12-11) — прайс «Премиум» за объект при 150 объектах
        // при оплате за год (3 990 ₽ − 25 % = 2 993 ₽), хоть тариф и «Стандарт»; разница — согласованная скидка от неё.
        ["1–49 объектов", `2${NB}993${NB}₽`, `−23${NB}%`, `2${NB}299${NB}₽`, true],
        ["50–99 объектов", `2${NB}993${NB}₽`, `−40${NB}%`, `1${NB}799${NB}₽`, false],
        ["100–149 объектов", `2${NB}993${NB}₽`, `−50${NB}%`, `1${NB}499${NB}₽`, false],
        ["150 и более объектов", `2${NB}993${NB}₽`, `−57${NB}%`, `1${NB}299${NB}₽`, false],
      ],
    );
    assert.equal(prices.agreed, "Индивидуально согласовано для МАУ «КП «ДК»»");
    assert.ok(prices.footnote?.includes("при 150 объектах: «Премиум», оплата за год"), prices.footnote ?? "");
    // 18 объектов: 18 × 2 299 = 41 382; «Премиум» со скидкой −20 % — 3 992 × 18 = 71 856; без скидки — 89 820.
    assert.ok(prices.network?.includes(`41${NB}382${NB}₽`), prices.network ?? "");
    assert.ok(prices.network?.includes(`71${NB}856${NB}₽`), prices.network ?? "");
    assert.ok(prices.network?.includes(`89${NB}820${NB}₽`), prices.network ?? "");
    // Условия — пункты: оплата, что входит, «заморозка» на лето.
    assert.equal(prices.terms.length, 3);
    assert.ok(prices.terms[0].includes("Постоплата"));
    assert.ok(prices.terms[2].startsWith("**Возможность «заморозки»**"), prices.terms[2]);
  });

  it("цена не ниже прайса — без зачёркнутой и без процента", () => {
    const content = contentOf("brief", CLIENT);
    const prices = setupPrices(content.design, { cycle: "month", tiers: [{ from: 1, priceRub: 5000 }] }, DEFAULT_PLAN_RATES, null);
    assert.equal(prices.tiles[0].old, null);
    assert.equal(prices.tiles[0].percent, null);
    assert.equal(prices.agreed, "Индивидуально согласовано для вашей сети");
  });

  it("без индивидуальных цен — шкала прайса за точку, без «согласовано»", () => {
    const content = contentOf("brief", { sphere: "cafe" });
    assert.equal(content.sheet?.kind, "brief");
    const { prices } = content.sheet;
    assert.equal(prices.agreed, null);
    assert.deepEqual(
      prices.tiles.map((tile) => tile.label),
      ["1–4 точки", "5–9 точек", "10–14 точек", "15–34 точки", "35 и более точек"],
    );
    assert.equal(prices.tiles[0].old, null);
    assert.equal(prices.tiles[4].percent, `−25${NB}%`);
  });

  it("кавычки ЕГРЮЛ — ёлочками, недостающие закрываются; подпись факсимиле — инициалы", () => {
    assert.equal(guillemets('МАУ "КП "ДК"'), "МАУ «КП «ДК»»");
    assert.equal(guillemets('ООО "Ромашка"'), "ООО «Ромашка»");
    assert.equal(guillemets("ИП Иванов"), "ИП Иванов");
    assert.equal(facsimileCaption("Волков Денис Владимирович"), `Д.${NB}В.${NB}Волков`);
    assert.equal(facsimileCaption("Команда WeSetup"), null);
  });

  it("данные клиента из карточки: адресат с компанией, обращение; число объектов во вступлении не пишется", () => {
    const content = contentOf("full", CLIENT);
    assert.equal(content.sheet?.kind, "full");
    assert.deepEqual(content.sheet.addressBlock, ["Генеральному директору", "МАУ «КП «ДК»»", "Гуторовой Марии Сергеевне"]);
    assert.equal(content.sheet.greeting, "Уважаемая Мария Сергеевна!");
    // Обращение к компании — своим абзацем, «СЕТАП — …» — следующим.
    assert.equal(content.sheet.intro.length, 2);
    assert.equal(content.sheet.intro[0], "Направляем предложение для МАУ «КП «ДК»»:");
    assert.ok(content.sheet.intro[1].startsWith("**СЕТАП — Ваш электронный ХАССП.** Полный"), content.sheet.intro[1]);
    assert.ok(!content.sheet.intro.join(" ").includes("18"), content.sheet.intro.join(" "));
    assert.equal(content.sheet.signer.name, "Волков Денис Владимирович");
    assert.equal(content.sheet.signer.phone, SETUP_SALES_PHONE);
    assert.equal(content.sheet.signer.email, SETUP_SALES_EMAIL);
  });
});

for (const variant of RENDERS) {
  describe(`КП «${variant.name}» — PDF`, () => {
    it("все сферы и худший случай окна — внутри полей, поток выше подписи", () => {
      for (const sphere of SPHERES) {
        for (const [kind, vars] of [
          ["client", { ...CLIENT, sphere }],
          ["plain", { sphere }],
          ["worst", { ...WORST, sphere }],
        ] as const) {
          const content = contentOf(variant.layout, vars);
          const render = variant.render(content);
          assertInside(render, variant.pages, `${variant.layout}-${kind}/${sphere}`);
          assertZone(render, `${variant.layout}-${kind}/${sphere}`);
          assert.equal(render.qr.url, content.design.contact.qrUrl);
        }
      }
    });

    it("renderProposalPdfDocument рисует этот вариант; не тот лист — ошибка", () => {
      const content = contentOf(variant.layout, CLIENT);
      const names = (render: ProposalPdfRender) => render.bounds.map((box) => box.what);
      assert.deepEqual(names(renderProposalPdfDocument(content)), names(variant.render(content)));
      assert.throws(() => variant.render(contentOf("letter", CLIENT)), new RegExp(variant.name));
    });

    it("бланк в две строки: краткое наименование, ИНН и телефон; почта — в подписи; без «**»", async () => {
      const content = contentOf(variant.layout, CLIENT);
      const text = await pdfText(variant.render(content).buffer);
      assert.ok(text.includes(plain(content.design.seller.nameShort)), "нет краткого наименования");
      assert.ok(text.includes(`ИНН ${content.design.seller.inn}`), "нет ИНН");
      assert.ok(!text.includes(content.design.seller.address), "адрес в шапке — шапка не в две строки");
      assert.ok(text.includes(plain(SETUP_SALES_PHONE)), "нет телефона отдела продаж");
      assert.ok(text.includes(SETUP_SALES_EMAIL), "нет sales@");
      assert.ok(text.includes("Уважаемая Мария Сергеевна!"), "нет обращения");
      assert.ok(text.includes("Волков Денис Владимирович"), "нет подписи");
      assert.ok(!text.includes("**"), "в листе напечатаны «**»");
    });

    it("плашка с печатью «ХАССП»: «Разработан при консультации…» и картинка печати внутри плашки", async () => {
      const render = variant.render(contentOf(variant.layout, CLIENT));
      assert.ok(plain(await pdfText(render.buffer)).includes(SETUP_TRUST_NOTE), "нет «Разработан при консультации…»");
      const box = render.bounds.find((item) => item.what === "flow-trust");
      const seal = render.bounds.find((item) => item.what === "flow-trust-seal");
      assert.ok(box && seal, "нет плашки или печати");
      assert.ok(seal.x0 >= box.x0 && seal.x1 <= box.x1 && seal.y0 >= box.y0 && seal.y1 <= box.y1, "печать вне плашки");
    });
  });
}

describe("КП СЕТАП: телефон в КП", () => {
  it("отдельный номер — в шапке, подвале и подписи всех трёх вариантов; телефонов сайта нет", async () => {
    for (const variant of RENDERS) {
      const content = contentOf(variant.layout, { ...CLIENT, phone: "+7 (495) 123-45-67" });
      assert.equal(content.design.contact.phone, "+7 (495) 123-45-67");
      if (content.sheet && "signer" in content.sheet) assert.equal(content.sheet.signer.phone, "+7 (495) 123-45-67");
      const text = await pdfText(variant.render(content).buffer);
      assert.ok(text.split("123-45-67").length - 1 >= 3, `${variant.name}: номер не в шапке, подвале и подписи`);
      assert.ok(!text.includes("109-65-43"), `${variant.name}: остался телефон сайта`);
    }
  });

  it("без номера — телефоны компании, как на сайте", () => {
    assert.equal(contentOf("full", CLIENT).design.contact.phone, SETUP_SALES_PHONE);
  });
});

describe("КП «Подробная» — тексты", () => {
  it("цены плитками, «согласовано», сумма на сеть и условия", async () => {
    const content = contentOf("full", CLIENT);
    assert.equal(content.sheet?.kind, "full");
    const text = await pdfText(renderFullPdf(content).buffer);
    for (const tile of content.sheet.prices.tiles) {
      assert.ok(text.includes(plain(tile.price)), `нет цены ${tile.price}`);
      if (tile.old) assert.ok(text.includes(plain(tile.old)), `нет зачёркнутой ${tile.old}`);
      if (tile.percent) assert.ok(text.includes(plain(tile.percent)), `нет разницы ${tile.percent}`);
    }
    assert.ok(text.includes("Индивидуально согласовано для МАУ «КП «ДК»»"), "нет «согласовано»");
    assert.ok(text.includes("Постоплата."), "нет условий");
    assert.ok(text.includes("Дополнительные услуги"), "нет доп. услуг");
  });
});

describe("КП «Email»", () => {
  it("письмо — само КП: фото, «Что вы теряете…», цена с зачёркнутой ценой прайса, бонус, контакт; ссылка в кнопках", () => {
    const content = contentOf("email", CLIENT);
    assert.equal(content.sheet?.kind, "email");
    const sheet = content.sheet;
    // У клиента 18 объектов — его диапазон «1–49»: 2 299 ₽ против 2 993 ₽ по прайсу.
    assert.equal(sheet.offer.price, `2${NB}299${NB}₽`);
    assert.equal(sheet.offer.old, `2${NB}993${NB}₽`);
    assert.equal(sheet.offer.percent, `−23${NB}%`);
    assert.equal(sheet.question.items.length, 4);
    const web = "https://wesetup.ru/kp/c/abc";
    const { html, text } = renderSetupEmailHtml(sheet, { web, message: "Мария Сергеевна, **добрый день**!" });
    assert.ok(html.includes("https://wesetup.ru/brand/kp-email-hero.jpg"), "нет фото сверху");
    assert.ok(html.includes("Что вы теряете, оставаясь на бумаге?"));
    assert.ok(html.includes(`2${NB}993${NB}₽`) && html.includes(`2${NB}299${NB}₽`), "нет цены");
    assert.ok(html.includes("<strong") && !html.includes("**"), "жирное не разобрано");
    assert.ok(html.split(`href="${web}"`).length - 1 >= 2, "кнопки не ведут на КП");
    assert.ok(text.includes(web));
  });

  it("без индивидуальных цен — «от» самой низкой цены шкалы; PDF-копия — «Подробная V2» на двух листах", () => {
    const content = contentOf("email", { sphere: "cafe" });
    assert.equal(content.sheet?.kind, "email");
    assert.ok(content.sheet.offer.price.startsWith("от"), content.sheet.offer.price);
    const render = renderProposalPdfDocument(content);
    assert.equal(render.pages, 2);
    assertInside(render, 2, "email-pdf");
  });
});

describe("КП «Email»: текст окна во вступлении", () => {
  it("без «Здравствуйте!» и подписи — они уже есть в письме", () => {
    assert.equal(
      messageBody("Здравствуйте!\n\nНаправляем КП для «Ромашки».\n\nПервые **14 дней** — бесплатно.\n\nС уважением, Анна\n+7 (495) 109-65-43"),
      "Направляем КП для «Ромашки».\n\nПервые **14 дней** — бесплатно.",
    );
    assert.equal(messageBody("Мария Сергеевна, добрый день!"), "Мария Сергеевна, добрый день!");
    assert.equal(messageBody(""), "");
  });
});

describe("КП «Подробная V2»", () => {
  it("два листа в стиле письма: фото, «Что вы теряете…», цена с зачёркнутой, условия, бонус, подпись с факсимиле", async () => {
    const content = contentOf("full2", CLIENT);
    assert.equal(content.sheet?.kind, "email");
    const render = renderFull2Pdf(content);
    const names = new Set(render.bounds.map((box) => box.what));
    for (const what of ["flow-hero-photo", "flow-question-num", "flow-offer-price", "flow-offer-strike", "flow-bonus-title", "zone-facsimile", "zone-qr"]) {
      assert.ok(names.has(what), `нет ${what}`);
    }
    const text = await pdfText(render.buffer);
    assert.ok(text.includes("Что вы теряете, оставаясь на бумаге?"));
    assert.ok(text.includes(plain(`2${NB}993${NB}₽`)) && text.includes(plain(`2${NB}299${NB}₽`)), "нет цены");
    assert.ok(text.includes("Постоплата."), "нет условий");
    // Данные клиента — из карточки.
    assert.ok(text.includes("МАУ «КП «ДК»»"), "нет клиента");
  });
});

describe("«Подробная»: текст по ширине", () => {
  it("строки абзаца, кроме последней, доходят до правого края", () => {
    const render = renderFullPdf(contentOf("full", CLIENT));
    const rows = render.bounds.filter((box) => box.what === "flow-text");
    const right = Math.max(...rows.map((box) => box.x1));
    const full = rows.filter((box) => Math.abs(box.x1 - right) < 0.05);
    assert.ok(full.length >= 3, `по ширине ${full.length} строк`);
  });
});

describe("КП СЕТАП: вид блока цен и условия из окна (2026-12-11)", () => {
  const SMALL: ProposalVars = {
    ...CLIENT,
    individual: {
      cycle: "month",
      tiers: [
        { from: 1, priceRub: 2990 },
        { from: 6, priceRub: 2790 },
      ],
      to: 10,
      compare: { kind: "custom", rub: 3490 },
      note: "",
      agreedNote: "при подключении всех объектов до 1 февраля",
      postpay: false,
    },
    freeze: false,
  };

  it("до N объектов, своя зачёркнутая, без подзаголовка, комментарий к «согласовано», без «Постоплаты» и «заморозки»", () => {
    const content = contentOf("full", SMALL);
    assert.equal(content.sheet?.kind, "full");
    if (content.sheet?.kind !== "full") return;
    const prices = content.sheet.prices;
    assert.deepEqual(
      prices.tiles.map((tile) => tile.label),
      ["1–5 объектов", "6–10 объектов"],
    );
    assert.equal(prices.tiles[0].old, `3${NB}490${NB}₽`);
    assert.equal(prices.tiles[0].percent, `−14${NB}%`);
    assert.equal(prices.note, null);
    assert.equal(prices.agreedNote, "при подключении всех объектов до 1 февраля");
    assert.equal(prices.footnote, "Зачёркнуто — цена за объект без индивидуальной скидки.");
    assert.equal(prices.terms.length, 1, prices.terms.join(" | "));
    assert.ok(prices.terms[0].startsWith("**В стоимость входят**"));
  });

  it("прайс при N объектах — в сноске; без зачёркнутой — ни цены, ни сноски; плашку можно выключить", () => {
    const at10 = setupPrices(contentOf("full", CLIENT).design, { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], compare: { kind: "price", objects: 10 } }, DEFAULT_PLAN_RATES, "Кафе");
    assert.match(at10.footnote ?? "", /при 10 объектах: «Премиум», оплата за год/);
    const none = setupPrices(contentOf("full", CLIENT).design, { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], compare: { kind: "none" }, agreed: false }, DEFAULT_PLAN_RATES, "Кафе");
    assert.ok(none.tiles.every((tile) => tile.old === null && tile.percent === null));
    assert.equal(none.footnote, null);
    assert.equal(none.agreed, null);
    assert.equal(none.agreedNote, null);
  });

  it("листы рисуются и остаются в полях; комментарий — в PDF рядом с плашкой; «Email» и V2 — без бонуса «Заморозка»", async () => {
    for (const variant of RENDERS) {
      const render = variant.render(contentOf(variant.layout, SMALL));
      assertInside(render, variant.pages, `${variant.name} (вид)`);
    }
    const full = renderFullPdf(contentOf("full", SMALL));
    assert.ok(full.bounds.some((box) => box.what === "flow-agreed-note"), "нет комментария к «согласовано»");
    const text = plain(await pdfText(full.buffer));
    assert.ok(text.includes("при подключении всех объектов до 1 февраля"));
    assert.ok(!text.includes("Постоплата"), "пункт «Постоплата» выключен");
    assert.ok(!text.includes("заморозки"), "«заморозка» выключена");
    const email = contentOf("email", SMALL);
    assert.equal(email.sheet?.kind === "email" ? email.sheet.bonus : "нет", null);
    const v2 = renderFull2Pdf(contentOf("full2", SMALL));
    assert.ok(!v2.bounds.some((box) => box.what === "flow-bonus-title"));
    const html = renderSetupEmailHtml(email.sheet?.kind === "email" ? email.sheet : (null as never), { web: "https://wesetup.ru/kp/c/x", assetOrigin: "https://wesetup.ru" }).html;
    assert.ok(!html.includes("&#10052;"), "в письме нет снежинки бонуса");
    assert.ok(html.includes("при подключении всех объектов до 1 февраля"), "комментарий — в строке под ценой письма");
  });

  it("по умолчанию — как раньше: прайс при 150, подзаголовок, плашка, «Постоплата» и «заморозка»", () => {
    const content = contentOf("full", CLIENT);
    if (content.sheet?.kind !== "full") return assert.fail("не «Подробная»");
    const prices = content.sheet.prices;
    assert.equal(prices.tiles[3].label, "150 и более объектов");
    assert.equal(prices.note, "чем больше подключённых объектов — тем ниже стоимость для каждого");
    assert.ok(prices.agreed?.startsWith("Индивидуально согласовано"));
    assert.equal(prices.terms.length, 3);
    assert.match(prices.footnote ?? "", /при 150 объектах/);
  });
});
