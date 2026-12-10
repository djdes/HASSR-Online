import assert from "node:assert/strict";
import test from "node:test";

import { JOURNALS_TOTAL } from "@/lib/journal-catalog";
import { ORG_SPHERES } from "@/lib/org-profile";
import { POINTS_DISCOUNT_LINE, SUMMER_FREEZE_TERM } from "@/lib/plan-catalog";
import { pluralRu } from "@/lib/plural-ru";

import { buildProposalContent, type ProposalContext } from "./content";
import { DEFAULT_INDIVIDUAL_TIERS, individualNetworkTotals, tierRangeLabel, type ProposalIndividual } from "./individual";
import { formatProposalRub as rub } from "./price";
import { stripEmphasis } from "./rich-text";
import { SAMPLE_PROMO_LIFETIME, sampleProposalContext } from "./sample";
import { letterAddressBlock, type ProposalSheet } from "./sheets";
import { capitalize, proposalSphereCopy } from "./spheres";
import type { ProposalVars } from "./types";

/** «Заморозка» на летние каникулы — в условиях каждого КП (владелец, 2026-12-10). */
const FREEZE = `${SUMMER_FREEZE_TERM}.`;

/*
 * Тексты трёх новых вариантов КП (2026-12-05, спека kp-variants): каждая
 * фраза — из таблицы спеки, числа — из `design` (тарифы, промокод,
 * индивидуальные цены), обещания — только проверенные. PDF и веб-версия
 * рисуют эти же строки.
 */

const CTX = sampleProposalContext({ now: new Date("2026-12-05T12:00:00+03:00") });
const OWNER = [...DEFAULT_INDIVIDUAL_TIERS];
const NETWORK: ProposalIndividual = { cycle: "month", tiers: OWNER, objects: 120 };
const ADDRESSEE = "Генеральному директору Куликовой Виктории Викторовне";
const plain = (value: string) => value.replace(/\s/g, " ");
const journals = `${JOURNALS_TOTAL} ${pluralRu(JOURNALS_TOTAL, "журнал", "журнала", "журналов")}`;

function sheetOf<K extends ProposalSheet["kind"]>(layout: K, vars: Partial<ProposalVars>, ctx: ProposalContext = CTX) {
  const content = buildProposalContent({ sphere: "restaurant", ...vars, layout } as ProposalVars, ctx);
  assert.ok(content.sheet, `sheet for ${layout}`);
  assert.equal(content.sheet.kind, layout);
  return { sheet: content.sheet as Extract<ProposalSheet, { kind: K }>, design: content.design, content };
}

/** Суммы в рублях из текста — без различия пробелов. */
function moneyIn(text: string): string[] {
  return (text.match(/\d{1,3}(?:[\s ]\d{3})*[\s ]₽/g) ?? []).map(plain);
}

// ───────────────────────────── «Коротко» ─────────────────────────────

test("short, regular: one big price per point, four bullets, the trial as the call to action", () => {
  const { sheet, design, content } = sheetOf("short", { companyName: "Кафе «Ромашка»", plan: "standard", addressee: ADDRESSEE, extras: { ppk: true, equipment: false } });
  assert.equal(sheet.kicker, "Предложение для Кафе «Ромашка»");
  assert.equal(plain(sheet.date), plain(`${content.dateLabel} г.`));
  assert.equal(sheet.addressee, ADDRESSEE);
  assert.deepEqual(sheet.headline, ["Журналы ХАССП и СанПиН —", "в телефоне сотрудников"]);
  assert.equal(sheet.sub, "Сотрудники отмечают сделанное с телефона, а вы сразу видите, что не сделано.");
  assert.equal(sheet.price.label, "Тариф «Стандарт» · при оплате за год");
  assert.equal(sheet.price.amount, design.price.year.monthly);
  assert.deepEqual(sheet.price.unit, ["в месяц", "за одну точку"]);
  assert.equal(
    plain(sheet.price.note ?? ""),
    plain(`или ${design.price.month.monthly} в месяц при помесячной оплате · ${design.price.year.total}, экономия ${design.price.year.saving}. ${FREEZE}`),
  );
  assert.equal(sheet.ladder, null);
  assert.equal(plain(sheet.extras ?? ""), "Отдельно: разработка программы производственного контроля — от 10 000 ₽.");
  assert.deepEqual(sheet.bullets.map((bullet) => plain(stripEmphasis(bullet))), [
    `${journals} в одном сервисе — включаете нужные`,
    "QR-код на месте: отсканировал телефоном — заполнил",
    "Не заполнили журнал — руководителю придёт напоминание",
    "Для проверки — журналы по форме СанПиН на печать",
  ]);
  assert.equal(plain(sheet.cta.title), "Попробуйте 14 дней бесплатно");
  assert.equal(sheet.cta.pdfText, "Карта не нужна: отсканируйте QR-код или свяжитесь со мной — помогу подключиться.");
  assert.equal(sheet.cta.webText, "Карта не нужна. Нажмите кнопку или свяжитесь со мной — помогу подключиться.");
  assert.equal(sheet.discountNote, null);
  assert.equal(sheet.validUntil, null);
  assert.equal(sheet.promoLine, null);
});

test("short, owner's network with 120 objects: the client's row price, the whole network, the ladder with the client's step", () => {
  const { sheet } = sheetOf("short", { companyName: "ООО «БФС»", plan: "premium", individual: NETWORK, validUntil: "2026-12-31" });
  assert.equal(sheet.price.label, "Ваша цена для сети · тариф «Премиум» · при оплате помесячно");
  assert.equal(plain(sheet.price.amount), "1 499 ₽");
  assert.deepEqual(sheet.price.unit, ["в месяц", "за объект · 120 объектов в сети"]);
  assert.equal(plain(sheet.price.note ?? ""), `Вся сеть — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽. ${FREEZE}`);
  assert.ok(sheet.ladder);
  assert.equal(sheet.ladder.caption, "Чем больше объектов в сети, тем ниже цена за каждый:");
  assert.deepEqual(sheet.ladder.steps.map((step) => step.range), OWNER.map((_, index) => tierRangeLabel(OWNER, index)));
  assert.deepEqual(sheet.ladder.steps.map((step) => plain(step.price)), ["2 299 ₽", "1 799 ₽", "1 499 ₽", "1 299 ₽"]);
  assert.deepEqual(sheet.ladder.steps.map((step) => step.current), [false, false, true, false]);
  assert.equal(plain(sheet.validUntil ?? ""), "Цены действуют до 31 декабря 2026 г.");
  assert.equal(sheet.discountNote, null);
});

test("short, network: plural of objects in the unit, yearly cycle in the label", () => {
  assert.equal(sheetOf("short", { plan: "premium", individual: { ...NETWORK, objects: 21 } }).sheet.price.unit[1], "за объект · 21 объект в сети");
  assert.equal(sheetOf("short", { plan: "premium", individual: { ...NETWORK, objects: 3 } }).sheet.price.unit[1], "за объект · 3 объекта в сети");
  assert.equal(sheetOf("short", { plan: "premium", individual: { ...NETWORK, cycle: "year" } }).sheet.price.label, "Ваша цена для сети · тариф «Премиум» · при оплате за год");
});

test("short, network without objects: «от» the lowest price, no network sentence, no current step", () => {
  const { sheet } = sheetOf("short", { plan: "premium", individual: { cycle: "month", tiers: OWNER } });
  assert.equal(plain(sheet.price.amount), "от 1 299 ₽");
  assert.deepEqual(sheet.price.unit, ["в месяц", "за один объект"]);
  assert.equal(sheet.price.note, FREEZE);
  assert.ok(sheet.ladder);
  assert.ok(sheet.ladder.steps.every((step) => !step.current));
});

test("short, a single row: its price without «от» and no ladder", () => {
  const { sheet } = sheetOf("short", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 2299 }] } });
  assert.equal(plain(sheet.price.amount), "2 299 ₽");
  assert.equal(sheet.ladder, null);
});

test("short, prices that do not fall with size: a neutral ladder caption", () => {
  const { sheet } = sheetOf("short", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 1500 }, { from: 50, priceRub: 1700 }] } });
  assert.equal(sheet.ladder?.caption, "Цена за объект в месяц по числу объектов в сети:");
  assert.equal(plain(sheet.price.amount), "от 1 500 ₽");
});

test("short, network price not below the list price: the total without «экономия»", () => {
  const { sheet, design } = sheetOf("short", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 5000 }], objects: 10 } });
  const totals = individualNetworkTotals({ cycle: "month", tiers: [{ from: 1, priceRub: 5000 }], objects: 10 }, CTX.rates!.premium.month);
  assert.ok(totals && totals.afterRub >= totals.beforeRub);
  assert.equal(plain(sheet.price.note ?? ""), plain(`Вся сеть — ${rub(totals.afterRub)} в месяц. ${FREEZE}`));
  assert.equal(design.price.networkTotals?.afterRub, totals.afterRub);
});

test("short, promo code: the discount note of the design and the code line", () => {
  const { sheet, design } = sheetOf("short", { promo: SAMPLE_PROMO_LIFETIME });
  assert.ok(design.price.discountNote);
  assert.equal(sheet.discountNote, design.price.discountNote);
  assert.equal(sheet.promoLine, "Промокод ROMASHKA10");
  assert.equal(sheet.price.amount, design.price.year.monthly);
});

test("short, non-food sphere: «СанПиН» without «ХАССП»", () => {
  const { sheet } = sheetOf("short", { sphere: "beauty" });
  assert.deepEqual(sheet.headline, ["Журналы СанПиН —", "в телефоне сотрудников"]);
  assert.ok(!JSON.stringify(sheet).includes("ХАССП"));
});

test("short, no company: the plain kicker", () => {
  assert.equal(sheetOf("short", {}).sheet.kicker, "Коммерческое предложение");
});

// ───────────────────────────── «Вопросы и ответы» ─────────────────────────────

test("faq, restaurant: six questions with checked answers, the price table, four steps", () => {
  const { sheet, design } = sheetOf("faq", { companyName: "Кафе «Ромашка»", plan: "standard", greeting: "Уважаемая Виктория Викторовна!", addressee: ADDRESSEE });
  const who = capitalize(proposalSphereCopy("restaurant").who);
  assert.equal(sheet.kicker, "Коммерческое предложение · тариф «Стандарт»");
  assert.equal(sheet.title, "6 вопросов перед подключением");
  assert.equal(sheet.subtitle, "СЕТАП для Кафе «Ромашка»");
  assert.equal(sheet.addressee, ADDRESSEE);
  assert.equal(sheet.intro, "Уважаемая Виктория Викторовна! Мы собрали короткие ответы на вопросы, которые обычно задают перед подключением.");
  assert.deepEqual(
    sheet.questions.map((item) => item.q),
    ["Что это такое?", "Как это работает?", "А так можно?", "А если кто-то забудет?", "Что показать проверяющему?", "А если не подойдёт?"],
  );
  assert.deepEqual(sheet.questions.map((item) => plain(stripEmphasis(item.a))), [
    `Электронные журналы ХАССП и СанПиН: ${journals} в одном сервисе вместо бумажных папок.`,
    `На холодильнике — QR-наклейка. ${who} сканирует её телефоном и вносит температуру — запись встаёт в журнал с именем того, кто заполнял.`,
    "Да. СанПиН 2.3/2.4.4282-26 прямо разрешает вести журналы в электронном виде.",
    "Руководителю придёт напоминание в Telegram и на почту. Пропуск видно до проверки, а не на ней.",
    "Журналы по форме СанПиН — на печать или по QR-коду для просмотра без входа в сервис.",
    "Первые 14 дней — бесплатно и без карты. Не подойдёт — просто не продлевайте.",
  ]);
  assert.equal(sheet.price.title, "Сколько стоит?");
  assert.ok(sheet.price.table);
  assert.deepEqual(sheet.price.table.columns, ["Как платить", "В месяц", "Экономия", "К оплате"]);
  assert.deepEqual(
    sheet.price.table.rows.map((row) => [row.label, row.monthly, row.saving, row.total, row.best]),
    [
      ["Помесячно", design.price.month.monthly, "—", design.price.month.total, false],
      ["Сразу за год", design.price.year.monthly, design.price.year.saving, design.price.year.total, true],
    ],
  );
  assert.equal(plain(sheet.price.note), plain(`Цена за одну точку (один адрес), без НДС. Скидка на все точки: ${POINTS_DISCOUNT_LINE}. ${FREEZE}`));
  assert.equal(sheet.price.ladder, null);
  assert.equal(sheet.price.network, null);
  assert.equal(sheet.steps.title, "Как начать?");
  assert.deepEqual(
    sheet.steps.items.map((item) => [item.title, plain(item.text)]),
    [
      ["Попробуйте", "14 дней бесплатно."],
      ["Договор", "По ЭДО или сканами."],
      ["Оплата", "По счёту, за месяц или за год."],
      ["Доступ", "1 рабочий день после оплаты."],
    ],
  );
  const card = sheetOf("faq", {}, sampleProposalContext({ now: CTX.now, invoiceReady: false })).sheet;
  assert.equal(card.steps.items[2].text, "Картой, за месяц или за год.");
  assert.equal(card.subtitle, "СЕТАП — электронные журналы");
});

test("faq: a greeting typed without an ending gets «!» so it does not run into the next sentence", () => {
  const intro = (greeting: string) => sheetOf("faq", { greeting }).sheet.intro;
  const rest = "Мы собрали короткие ответы на вопросы, которые обычно задают перед подключением.";
  assert.equal(intro("Добрый день, Анна Сергеевна"), `Добрый день, Анна Сергеевна! ${rest}`);
  assert.equal(intro("Добрый день, Анна Сергеевна,"), `Добрый день, Анна Сергеевна! ${rest}`);
  assert.equal(intro("Здравствуйте."), `Здравствуйте. ${rest}`);
  assert.equal(intro("Анна Сергеевна, добрый день…"), `Анна Сергеевна, добрый день… ${rest}`);
  assert.equal(intro("Уважаемая Анна Сергеевна!"), `Уважаемая Анна Сергеевна! ${rest}`);
});

test("faq, salon and pool: the poster scenario, the install answer, nothing about fridges or food rules", () => {
  for (const sphere of ["beauty", "fitness"] as const) {
    const copy = proposalSphereCopy(sphere);
    assert.ok(copy.poster && !copy.food);
    const { sheet } = sheetOf("faq", { sphere });
    assert.equal(sheet.questions[1].a, `${copy.poster.place} ${capitalize(copy.who)} сканирует его телефоном — открывается форма журнала. ${copy.poster.entry}`);
    assert.equal(sheet.questions[2].q, "Нужно что-то устанавливать?");
    assert.equal(stripEmphasis(sheet.questions[2].a), "Нет. Сотрудник наводит камеру телефона на QR-код — открывается форма журнала.");
    assert.ok(sheet.questions[0].a.startsWith("Электронные журналы СанПиН:"));
    const text = JSON.stringify(sheet);
    assert.ok(!/холодильн|ХАССП|4282/i.test(text), `${sphere}: ${text.match(/холодильн|ХАССП|4282/i)?.[0]}`);
  }
});

test("faq, network: the ladder instead of the table, the network sentence, the per-object note", () => {
  const { sheet } = sheetOf("faq", { plan: "premium", individual: NETWORK });
  assert.equal(sheet.price.table, null);
  assert.equal(sheet.price.ladder?.steps.length, 4);
  assert.equal(plain(sheet.price.network ?? ""), "Для 120 объектов — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽.");
  assert.equal(sheet.price.note, `Цена за объект в месяц при оплате помесячно, без НДС. ${FREEZE}`);
  const single = sheetOf("faq", { plan: "premium", individual: { cycle: "year", tiers: [{ from: 1, priceRub: 2299 }] } }).sheet;
  assert.equal(single.price.ladder?.steps.length, 1);
  assert.equal(single.price.ladder?.caption, "Цена за объект в месяц:");
  assert.equal(single.price.network, null);
  assert.equal(single.price.note, `Цена за объект в месяц при оплате за год, без НДС. ${FREEZE}`);
  const flat = sheetOf("faq", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 5000 }], objects: 1 } }).sheet;
  assert.ok(!plain(flat.price.network ?? "").includes("экономия"));
});

// ───────────────────────────── «Письмо» ─────────────────────────────

test("letter address block: post, company, name like a business letter", () => {
  assert.deepEqual(letterAddressBlock(ADDRESSEE, "Кафе «Ромашка»"), ["Генеральному директору", "Кафе «Ромашка»", "Куликовой Виктории Викторовне"]);
  assert.deepEqual(letterAddressBlock(ADDRESSEE, null), ["Генеральному директору", "Куликовой Виктории Викторовне"]);
  assert.deepEqual(letterAddressBlock("Директору", "ООО «БФС»"), ["Директору", "ООО «БФС»"]);
  assert.deepEqual(letterAddressBlock(null, "ООО «БФС»"), ["ООО «БФС»"]);
  assert.deepEqual(letterAddressBlock(null, null), []);
  assert.deepEqual(letterAddressBlock("Директору ООО «БФС» Волкову Денису Владимировичу", "ООО «БФС»"), ["Директору ООО «БФС»", "Волкову Денису Владимировичу"]);
});

test("letter address block: a one-word post (the window's default from ЕГРЮЛ), a capitalised post and a double surname split too; a bare name stays one line", () => {
  // `defaultAddressee`: «ДИРЕКТОР» → «Директору …», без должности → «Руководителю …».
  assert.deepEqual(letterAddressBlock("Директору Куликовой Виктории Викторовне", "ООО «БФС»"), ["Директору", "ООО «БФС»", "Куликовой Виктории Викторовне"]);
  assert.deepEqual(letterAddressBlock("Руководителю Смирнову Ивану Петровичу", "ООО «БФС»"), ["Руководителю", "ООО «БФС»", "Смирнову Ивану Петровичу"]);
  assert.deepEqual(letterAddressBlock("Генеральному Директору Куликовой Виктории Викторовне", null), ["Генеральному Директору", "Куликовой Виктории Викторовне"]);
  assert.deepEqual(letterAddressBlock("Директору Римскому-Корсакову Николаю Андреевичу", "ООО «БФС»"), ["Директору", "ООО «БФС»", "Римскому-Корсакову Николаю Андреевичу"]);
  assert.deepEqual(letterAddressBlock("Иванову Ивану Ивановичу", "ООО «БФС»"), ["Иванову Ивану Ивановичу", "ООО «БФС»"]);
});

test("letter, restaurant: three paragraphs, the price with a per-day figure, closing and P.S.", () => {
  const { sheet, design, content } = sheetOf("letter", { companyName: "Кафе «Ромашка»", plan: "standard", addressee: ADDRESSEE, greeting: "Уважаемая Виктория Викторовна!" });
  assert.equal(plain(sheet.date), plain(`${content.dateLabel} г.`));
  assert.equal(sheet.kicker, "Коммерческое предложение");
  assert.deepEqual(sheet.addressBlock, ["Генеральному директору", "Кафе «Ромашка»", "Куликовой Виктории Викторовне"]);
  assert.equal(sheet.greeting, "Уважаемая Виктория Викторовна!");
  assert.deepEqual(sheet.paragraphs.map(stripEmphasis), [
    "Коротко расскажу, как СЕТАП упростит журналы вашего ресторана.",
    "Бумажные журналы легко забыть заполнить или потерять, а перед проверкой их приходится разыскивать и дописывать. В СЕТАП журналы ХАССП и СанПиН ведутся в телефоне: на холодильнике висит QR-наклейка, сотрудник сканирует её и вносит температуру — запись встаёт в журнал с именем того, кто заполнял. Не заполнили журнал — руководителю придёт напоминание в Telegram и на почту.",
    "Перед проверкой ничего не нужно искать: журналы по форме СанПиН печатаются из сервиса или открываются по QR-коду без входа. Вести их в электронном виде прямо разрешает СанПиН 2.3/2.4.4282-26.",
  ]);
  const perDay = rub(Math.round(design.price.year.totalRub / 365));
  assert.deepEqual(
    sheet.price.map((line) => [plain(line.text), line.strong]),
    [
      [plain(`Стоимость — ${design.price.year.monthly} в месяц за точку при оплате за год, это около ${perDay} в день.`), true],
      [plain(`При помесячной оплате — ${design.price.month.monthly} в месяц. Скидка на все точки: ${POINTS_DISCOUNT_LINE}.`), false],
      ["Отдельно: разработка программы производственного контроля — от 10 000 ₽.", false],
      [FREEZE, false],
    ],
  );
  assert.equal(
    plain(stripEmphasis(sheet.closing.pdf)),
    "Первые 14 дней — бесплатно и без карты: зарегистрироваться можно по QR-коду ниже. Если удобнее, ответьте на это письмо или позвоните мне — помогу всё настроить.",
  );
  assert.equal(
    plain(stripEmphasis(sheet.closing.web)),
    "Первые 14 дней — бесплатно и без карты: зарегистрироваться можно по кнопке ниже. Если удобнее, ответьте на это письмо или позвоните мне — помогу всё настроить.",
  );
  assert.equal(sheet.regards, "С уважением,");
  assert.equal(sheet.ps, "Начать можно с одной точки, а остальные подключить, когда убедитесь, что это удобно.");
});

test("letter, owner's network: the price range ascending, the network sentence, the validity, P.S. about objects", () => {
  const { sheet } = sheetOf("letter", { companyName: "ООО «БФС»", plan: "premium", individual: NETWORK, validUntil: "2026-12-31", extras: { ppk: false, equipment: false } });
  assert.deepEqual(
    sheet.price.map((line) => [plain(line.text), line.strong]),
    [
      ["Для вашей сети — индивидуальные цены: от 1 299 ₽ до 2 299 ₽ за объект в месяц при оплате помесячно.", true],
      ["Для 120 объектов это 179 880 ₽ в месяц вместо 598 800 ₽ — экономия 418 920 ₽.", false],
      ["Цены действуют до 31 декабря 2026 г.", false],
      [FREEZE, false],
    ],
  );
  assert.equal(sheet.ps, "Начать можно с нескольких объектов, а остальные подключить, когда убедитесь, что это удобно.");
});

test("letter, network: the first paragraph speaks of the network, never of a «точка» (fast food copy says «вашей точки»)", () => {
  assert.equal(sheetOf("letter", { sphere: "fastfood", plan: "premium", individual: NETWORK }).sheet.paragraphs[0], "Коротко расскажу, как СЕТАП упростит журналы вашей сети.");
  assert.equal(sheetOf("letter", { sphere: "fastfood" }).sheet.paragraphs[0], "Коротко расскажу, как СЕТАП упростит журналы вашей точки.");
});

test("letter, network variants: a single price, no objects with falling prices, the yearly cycle, no saving", () => {
  const single = sheetOf("letter", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 2299 }] }, extras: { ppk: false, equipment: false } }).sheet;
  assert.deepEqual(single.price.map((line) => plain(line.text)), ["Для вашей сети — индивидуальная цена: 2 299 ₽ за объект в месяц при оплате помесячно.", FREEZE]);
  const falling = sheetOf("letter", { plan: "premium", individual: { cycle: "year", tiers: OWNER }, extras: { ppk: false, equipment: false } }).sheet;
  assert.deepEqual(falling.price.map((line) => plain(line.text)), [
    "Для вашей сети — индивидуальные цены: от 1 299 ₽ до 2 299 ₽ за объект в месяц при оплате за год.",
    "Чем больше объектов в сети, тем ниже цена за каждый.",
    FREEZE,
  ]);
  const flat = sheetOf("letter", { plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 5000 }], objects: 10 }, extras: { ppk: false, equipment: false } }).sheet;
  assert.equal(plain(flat.price[1].text), "Для 10 объектов это 50 000 ₽ в месяц.");
});

test("letter, salon: the poster scenario and no food rule", () => {
  const { sheet } = sheetOf("letter", { sphere: "beauty" });
  assert.equal(sheet.paragraphs[0], "Коротко расскажу, как СЕТАП упростит журналы вашего салона.");
  assert.ok(stripEmphasis(sheet.paragraphs[1]).includes("В СЕТАП журналы СанПиН ведутся в телефоне: QR-плакат висит на рабочем месте, сотрудник сканирует его и вносит запись — она встаёт в журнал с именем того, кто заполнял."));
  assert.equal(stripEmphasis(sheet.paragraphs[2]), "Перед проверкой ничего не нужно искать: журналы по форме СанПиН печатаются из сервиса или открываются по QR-коду без входа.");
});

// ───────────────────────────── честность ─────────────────────────────

test("honesty sweep: every layout × sphere × regular/network — no forbidden word, one word per sheet, prices from the design", () => {
  for (const layout of ["short", "faq", "letter"] as const) {
    for (const { value: sphere } of ORG_SPHERES) {
      for (const mode of ["regular", "network"] as const) {
        const vars: ProposalVars =
          mode === "network"
            ? { sphere, layout, plan: "premium", companyName: "ООО «БФС»", individual: NETWORK, validUntil: "2026-12-31" }
            : { sphere, layout, companyName: "Кафе «Ромашка»", promo: SAMPLE_PROMO_LIFETIME };
        const content = buildProposalContent(vars, CTX);
        const label = `${layout}/${sphere}/${mode}`;
        const text = JSON.stringify(content.sheet);
        assert.ok(!/бланк/i.test(text), `${label}: «бланк»`);
        if (mode === "network") assert.ok(!/точк/i.test(text), `${label}: «точк» in a per-object sheet`);
        else assert.ok(/точк/i.test(text), `${label}: a per-point sheet must say «точка»`);
        if (!proposalSphereCopy(sphere).food) assert.ok(!/ХАССП|4282|холодильн/i.test(text), `${label}: food words`);
        if (mode === "regular") {
          const allowed = new Set(moneyIn(JSON.stringify(content.design.price)));
          if (layout === "letter") allowed.add(plain(rub(Math.round(content.design.price.year.totalRub / 365))));
          for (const amount of moneyIn(text)) assert.ok(allowed.has(amount), `${label}: ${amount} is not from the design`);
        }
      }
    }
  }
});

test("ladder steps carry a label with the noun, agreeing with the last number of the range", () => {
  const tiers = [
    { from: 1, priceRub: 3000 },
    { from: 2, priceRub: 2800 },
    { from: 5, priceRub: 2600 },
    { from: 22, priceRub: 2400 },
  ];
  const { sheet } = sheetOf("short", { individual: { cycle: "month", tiers, objects: null } });
  assert.ok(sheet.ladder);
  assert.deepEqual(
    sheet.ladder.steps.map((step) => step.label),
    ["1 объект", "2–4 объекта", "5–21 объект", "22 и более объектов"],
  );
  const owner = sheetOf("faq", { individual: NETWORK }).sheet;
  assert.deepEqual(owner.price.ladder?.steps.map((step) => step.label), ["1–49 объектов", "50–99 объектов", "100–149 объектов", "150 и более объектов"]);
});

// ───────────────────────────── жирное ─────────────────────────────

test("bold: the key facts are marked «**…**» — the short bullets, the answers, the letter (2026-12-05)", () => {
  assert.deepEqual(sheetOf("short", {}).sheet.bullets.map(plain), [
    `**${journals}** в одном сервисе — включаете нужные`,
    "**QR-код на месте**: отсканировал телефоном — заполнил",
    "Не заполнили журнал — **руководителю придёт напоминание**",
    "Для проверки — **журналы по форме СанПиН** на печать",
  ]);
  const faq = sheetOf("faq", {}).sheet.questions.map((item) => plain(item.a));
  assert.equal(faq[0], `Электронные журналы ХАССП и СанПиН: **${journals} в одном сервисе** вместо бумажных папок.`);
  assert.ok(!faq[1].includes("**"), "«Как это работает?» stays plain");
  assert.equal(faq[2], "Да. СанПиН 2.3/2.4.4282-26 **прямо разрешает** вести журналы в электронном виде.");
  assert.equal(faq[3], "Руководителю придёт **напоминание в Telegram и на почту**. Пропуск видно до проверки, а не на ней.");
  assert.equal(faq[4], "**Журналы по форме СанПиН** — на печать или по QR-коду для просмотра без входа в сервис.");
  assert.equal(faq[5], "Первые **14 дней — бесплатно и без карты**. Не подойдёт — просто не продлевайте.");
  assert.equal(
    plain(sheetOf("faq", { sphere: "beauty" }).sheet.questions[2].a),
    "Нет. Сотрудник **наводит камеру телефона на QR-код** — открывается форма журнала.",
  );
  const letter = sheetOf("letter", {}).sheet;
  assert.ok(!letter.paragraphs[0].includes("**"));
  assert.ok(letter.paragraphs[1].includes("В СЕТАП **журналы ХАССП и СанПиН ведутся в телефоне**: на холодильнике"));
  assert.ok(letter.paragraphs[1].endsWith("Не заполнили журнал — **руководителю придёт напоминание** в Telegram и на почту."));
  assert.ok(letter.paragraphs[2].startsWith("Перед проверкой ничего не нужно искать: журналы по форме СанПиН **печатаются из сервиса** или"));
  assert.ok(plain(letter.closing.pdf).startsWith("**Первые 14 дней — бесплатно и без карты**: зарегистрироваться можно по QR-коду ниже."));
  assert.ok(plain(letter.closing.web).startsWith("**Первые 14 дней — бесплатно и без карты**: зарегистрироваться можно по кнопке ниже."));
  for (const value of [letter.greeting, letter.regards, letter.ps, ...letter.price.map((line) => line.text)]) assert.ok(!value.includes("**"), value);
  assert.ok(sheetOf("letter", { sphere: "beauty" }).sheet.paragraphs[1].includes("В СЕТАП **журналы СанПиН ведутся в телефоне**: QR-плакат"));
});
