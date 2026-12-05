import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";

import { buildProposalContent, type ProposalContext } from "./content";
import { ABOUT_MAX, DEFAULT_INDIVIDUAL_TIERS, INCLUDED_ITEM_MAX, INCLUDED_MAX_ITEMS, MAX_INDIVIDUAL_TIERS } from "./individual";
import {
  MARGIN_BOTTOM,
  MARGIN_TOP,
  MARGIN_X,
  PAGE_H,
  PAGE_W,
  PROPOSAL_OVERFLOW_MESSAGE,
  ProposalOverflowError,
  renderProposalPdfDocument,
  type ProposalPdfRender,
} from "./pdf";
import { SAMPLE_PROMO_LIFETIME, SAMPLE_PROMO_UNTIL, sampleProposalContext } from "./sample";
import type { ProposalPlan, ProposalPromo, ProposalVars } from "./types";

/**
 * КП всегда на ОДНОМ листе A4 и ничего не выходит за поля. Полная матрица
 * (все сферы × 3 варианта промокода × короткое/длинное название) с проверкой
 * текста через pdf.js и чтением QR — в скриптах задачи
 * (`.agent/tasks/proposal-kp/verify-pdf.ts`); здесь — все сферы в худшем
 * случае (длинное название, промокод со сроком, заметки) и выборочно
 * остальные варианты.
 */

const LONG_NAME = "Общество с ограниченной ответственностью «Столовая при заводе металлоконструкций»".slice(0, 80);
const EPS = 0.01;

function check(
  sphere: OrgSphere,
  promo: ProposalPromo | null,
  companyName: string | null,
  context: ProposalContext = sampleProposalContext(),
) {
  const content = buildProposalContent(
    { sphere, companyName, recipientName: companyName ? "Анна Сергеевна" : null, promo },
    context,
  );
  const render = renderProposalPdfDocument(content);
  assertOnePage(render, sphere);
  assert.equal(render.qr.url, content.offer.ctaUrl);
  return render;
}

/** Один лист, всё внутри полей, QR не мельче 15 мм (дизайн 2026-10-30), настоящий PDF. */
function assertOnePage(render: ProposalPdfRender, label: string) {
  assert.equal(render.pages, 1, `${label}: страниц ${render.pages}`);
  for (const box of render.bounds) {
    assert.ok(box.x0 >= MARGIN_X - EPS && box.x1 <= PAGE_W - MARGIN_X + EPS, `${label}: ${box.what} за левым/правым полем (${box.x0.toFixed(1)}–${box.x1.toFixed(1)})`);
    assert.ok(box.y0 >= MARGIN_TOP - EPS && box.y1 <= PAGE_H - MARGIN_BOTTOM + EPS, `${label}: ${box.what} за верхним/нижним полем (${box.y0.toFixed(1)}–${box.y1.toFixed(1)})`);
  }
  assert.ok(render.qr.box.x1 - render.qr.box.x0 >= 15 - EPS, `${label}: QR мельче 15 мм`);
  assert.equal(render.buffer.subarray(0, 5).toString("latin1"), "%PDF-");
}

describe("PDF КП — один лист A4", () => {
  it(`длинное название (${LONG_NAME.length} знаков) и промокод со сроком — все сферы`, () => {
    assert.equal(LONG_NAME.length, 80);
    for (const { value } of ORG_SPHERES) check(value, SAMPLE_PROMO_UNTIL, LONG_NAME);
  });

  it("персональный код рассылки: навсегда со сроком активации + акция — все сферы, длинное название", () => {
    // Больше всего пояснений: срок кода, «цена с акцией, дальше…», бесплатный период.
    const promo: ProposalPromo = { ...SAMPLE_PROMO_LIFETIME, endsAt: new Date("2026-10-13T20:59:59.999Z") };
    const context = sampleProposalContext({
      promotion: { id: "p1", title: "Осень", percent: 20, startsAt: "2026-09-01T00:00:00.000Z", endsAt: "2026-10-10T21:00:00.000Z" },
    });
    for (const { value } of ORG_SPHERES) {
      const render = check(value, promo, LONG_NAME, context);
      assert.ok(render.pages === 1);
    }
  });

  it("без промокода и с промокодом навсегда — выборочно", () => {
    for (const sphere of ["restaurant", "education", "hotel", "beauty", "medical"] as OrgSphere[]) {
      check(sphere, null, null);
      check(sphere, SAMPLE_PROMO_LIFETIME, "Кафе «Ромашка»");
    }
  });

  it("QR с промокодом ведёт на /promo/<CODE>?s=<сфера>", () => {
    const render = check("cafe", SAMPLE_PROMO_LIFETIME, "Кафе «Ромашка»");
    assert.equal(render.qr.url, "https://wesetup.ru/promo/ROMASHKA10?s=cafe");
    // Модуль QR на бумаге не мельче 0,5 мм — читается любой камерой.
    assert.ok(render.qr.module >= 0.5, `модуль ${render.qr.module.toFixed(2)} мм`);
  });
});

// ─────────── индивидуальные цены для сети (окно «КП для …», 2026-12-04) ───────────

const LONG_ADDRESSEE = "Исполнительному директору сети ресторанов Константинопольской Виктории Александровне";
const WORDS = "журналы документы задачи сотрудники руководитель проверка температура уборка оборудование договор протокол".split(" ");

/** Обычные слова ровно на `length` знаков — так переносы как у настоящего текста. */
function filler(length: number, seed = 0): string {
  let out = "";
  for (let i = seed; out.length < length; i += 1) out += `${out ? " " : ""}${WORDS[i % WORDS.length]}`;
  out = out.slice(0, length);
  return out.endsWith(" ") ? `${out.slice(0, -1)}я` : out;
}

function renderNetwork(vars: Omit<ProposalVars, "sphere"> & { sphere?: ProposalVars["sphere"] }) {
  return renderProposalPdfDocument(buildProposalContent({ sphere: "restaurant", ...vars }, sampleProposalContext()));
}

describe("PDF КП — индивидуальные цены для сети", () => {
  it("случай владельца: ресторан, «Премиум», 4 строки цен, оба «Дополнительно», длинные название и адресат", () => {
    const render = renderNetwork({
      companyName: LONG_NAME,
      addressee: LONG_ADDRESSEE,
      plan: "premium",
      extras: { ppk: true, equipment: true },
      individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS] },
    });
    assertOnePage(render, "владелец");
    const strikes = render.bounds.filter((box) => box.what === "price-strike");
    assert.equal(strikes.length, 4, "обычная цена зачёркнута в каждой из 4 строк");
    // Черта проходит по самой обычной цене, а не рядом.
    const bases = render.bounds.filter((box) => box.what === "price-base");
    for (const strike of strikes) {
      assert.ok(
        bases.some((box) => strike.x0 >= box.x0 - EPS && strike.x1 <= box.x1 + EPS && strike.y0 >= box.y0 && strike.y1 <= box.y1),
        `черта ${strike.x0.toFixed(1)}–${strike.x1.toFixed(1)} не на обычной цене`,
      );
    }
    assert.ok(render.bounds.filter((box) => box.what === "included-item").length >= 6, "пункты «Что входит в «Премиум»»");
    assert.ok(!render.bounds.some((box) => box.what === "compare-table"), "у «Премиума» список вместо таблицы сравнения");
  });

  it("цена не ниже обычной — без зачёркивания; цена до 1 000 000 ₽ не наезжает на соседние колонки", () => {
    const vars = {
      plan: "premium" as const,
      individual: { cycle: "month" as const, tiers: [{ from: 1, priceRub: 5500 }, { from: 9999, priceRub: 1_000_000 }] },
    };
    const content = buildProposalContent({ sphere: "restaurant", ...vars }, sampleProposalContext());
    assert.equal(content.design.price.individual?.rows.length, 2, "таблица сети со строкой 1 000 000 ₽");
    const render = renderNetwork(vars);
    assertOnePage(render, "без скидки");
    assert.equal(render.bounds.filter((box) => box.what === "price-strike").length, 0);
    const cells = render.bounds.filter((box) => box.what === "price-cell" || box.what === "price-base");
    for (const [i, a] of cells.entries()) {
      for (const b of cells.slice(i + 1)) {
        const sameRow = a.y0 < b.y1 && b.y0 < a.y1;
        const apart = a.x1 <= b.x0 || b.x1 <= a.x0;
        assert.ok(!sameRow || apart, `ячейки таблицы цен наезжают: ${a.x0.toFixed(1)}–${a.x1.toFixed(1)} и ${b.x0.toFixed(1)}–${b.x1.toFixed(1)}`);
      }
    }
  });

  it(`худший случай: ${MAX_INDIVIDUAL_TIERS} строк цен, ${INCLUDED_MAX_ITEMS} пунктов по ${INCLUDED_ITEM_MAX} знаков, вступление ${ABOUT_MAX} знаков`, () => {
    // Все цены ниже обычной любого тарифа — зачёркнуты все строки.
    const tiers = [1, 9000, 9100, 9200, 9300, 9999].map((from, i) => ({ from, priceRub: 990 - i * 100 }));
    assert.equal(tiers.length, MAX_INDIVIDUAL_TIERS);
    const included = Array.from({ length: INCLUDED_MAX_ITEMS }, (_, i) => filler(INCLUDED_ITEM_MAX, i));
    const about = filler(ABOUT_MAX, 3);
    assert.equal(about.length, ABOUT_MAX);
    for (const plan of ["premium", "standard", "vip"] as ProposalPlan[]) {
      for (const sphere of ["restaurant", "beauty"] as const) {
        const render = renderNetwork({
          sphere,
          companyName: LONG_NAME,
          addressee: LONG_ADDRESSEE,
          plan,
          extras: { ppk: true, equipment: true },
          individual: { cycle: "year", tiers },
          about,
          included,
        });
        assertOnePage(render, `${sphere}/${plan}`);
        assert.equal(render.bounds.filter((box) => box.what === "price-strike").length, MAX_INDIVIDUAL_TIERS, `${sphere}/${plan}: зачёркнуто`);
        if (plan !== "premium") {
          assert.ok(render.bounds.some((box) => box.what === "compare-table"), `${sphere}/${plan}: таблица сравнения`);
          assert.ok(!render.bounds.some((box) => box.what === "compare-price-label"), `${sphere}/${plan}: строка цен прайса скрыта`);
        }
      }
    }
  });

  it("переполнение листа — своя ошибка с понятным текстом", () => {
    const error = new ProposalOverflowError("cafe");
    assert.ok(error instanceof Error);
    assert.equal(error.name, "ProposalOverflowError");
    assert.equal(error.message, PROPOSAL_OVERFLOW_MESSAGE);
    assert.equal(PROPOSAL_OVERFLOW_MESSAGE, "КП не помещается на один лист A4 — сократите адресата, обращение, вступление или список «Что входит»");
  });
});

describe("PDF КП — сумма на сеть, срок цен, длинные адресат и обращение", () => {
  /** «ВИП» на пределах окна: 6 строк цен, вступление 400 знаков, название 80, сеть 9 999 объектов, срок цен. */
  const VIP_LIMITS = {
    companyName: LONG_NAME,
    plan: "vip" as const,
    extras: { ppk: true, equipment: true },
    individual: { cycle: "year" as const, tiers: [1, 9000, 9100, 9200, 9300, 9999].map((from, i) => ({ from, priceRub: 990 - i * 100 })), objects: 9999 },
    validUntil: "2026-12-31",
    about: filler(ABOUT_MAX, 3),
  };
  const inside = (render: ProposalPdfRender, what: string) => {
    const boxes = render.bounds.filter((box) => box.what === what);
    assert.ok(boxes.length > 0, `нет ${what}`);
    for (const box of boxes) assert.ok(box.x0 >= MARGIN_X - EPS && box.x1 <= PAGE_W - MARGIN_X + EPS, `${what} за полем`);
  };

  it("случай владельца + 120 объектов и срок цен: строки на листе, лист один", () => {
    const render = renderNetwork({
      companyName: LONG_NAME,
      addressee: LONG_ADDRESSEE,
      plan: "premium",
      extras: { ppk: true, equipment: true },
      individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
      validUntil: "2026-12-31",
    });
    assertOnePage(render, "владелец + сеть");
    inside(render, "price-network");
    inside(render, "price-validity");
    const network = render.bounds.filter((box) => box.what === "price-network");
    const table = render.bounds.find((box) => box.what === "price-table")!;
    const note = render.bounds.filter((box) => box.what === "price-note");
    assert.ok(Math.min(...network.map((box) => box.y0)) >= table.y1 - EPS, "строка на сеть под таблицей");
    assert.ok(Math.max(...network.map((box) => box.y1)) <= Math.min(...note.map((box) => box.y0)) + EPS, "строка на сеть над мелкими примечаниями");
  });

  it("адресат 200 знаков и обращение 120 знаков обычными словами — переносятся, лист один", () => {
    const addressee = filler(200, 1);
    const greeting = filler(120, 5);
    assert.equal(addressee.length, 200);
    assert.equal(greeting.length, 120);
    for (const plan of ["premium", "standard"] as ProposalPlan[]) {
      const render = renderNetwork({
        companyName: LONG_NAME,
        addressee,
        greeting,
        plan,
        extras: { ppk: true, equipment: true },
        individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
        validUntil: "2026-12-31",
      });
      assertOnePage(render, `длинные адресат и обращение / ${plan}`);
      assert.ok(render.bounds.filter((box) => box.what === "addressee").length >= 2, "адресат в несколько строк");
    }
    // Те же адресат и обращение на «ВИП» с остальными полями на пределах — тоже один лист.
    assertOnePage(renderNetwork({ ...VIP_LIMITS, addressee, greeting }), "ВИП на пределах + длинные адресат и обращение");
  });

  it("широкие адресат и обращение сверх листа — ProposalOverflowError с новым текстом", () => {
    // Тот же «ВИП» на пределах, что помещается с обычными словами выше, — но адресат и обращение из широких букв.
    assert.throws(
      () => renderNetwork({ ...VIP_LIMITS, addressee: "Ш".repeat(200), greeting: "Ш".repeat(120) }),
      (error: unknown) => error instanceof ProposalOverflowError && error.message === PROPOSAL_OVERFLOW_MESSAGE,
    );
  });
});
