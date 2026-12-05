import assert from "node:assert/strict";
import test from "node:test";

import { buildProposalContent } from "./content";
import { equipmentFromRub, senderDisplayName, senderSignature } from "./design";
import { DEFAULT_INDIVIDUAL_TIERS, PREMIUM_INCLUDED_DEFAULT, individualNetworkTotals, proposalAboutDefault } from "./individual";
import { formatProposalRub as rub } from "./price";
import { SAMPLE_PROMO_LIFETIME, sampleProposalContext } from "./sample";

const plain = (value: string) => value.replace(/\s/g, " ");

test("prices come from the tariff rates, not from constants in the text", () => {
  const ctx = sampleProposalContext({ rates: { standard: { month: 3500, year: 2500 }, premium: { month: 6000, year: 4500 }, vip: { month: 13000, year: 9000 } } });
  const standard = buildProposalContent({ sphere: "cafe" }, ctx).design;
  assert.equal(standard.planName, "Стандарт");
  assert.equal(plain(standard.price.month.monthly), "3 500 ₽");
  assert.equal(plain(standard.price.year.monthly), "2 500 ₽");
  assert.equal(plain(standard.price.year.total), "30 000 ₽ за год");
  assert.equal(plain(standard.price.year.saving), "12 000 ₽");
  assert.deepEqual(standard.comparison.priceRow!.values.map(plain), ["2 500 ₽", "4 500 ₽"]);
  const premium = buildProposalContent({ sphere: "cafe", plan: "premium" }, ctx).design;
  assert.equal(plain(premium.price.month.total), "6 000 ₽ в месяц");
  assert.equal(premium.comparison.current, 1);
});

test("extras: ППК in both plans, sensors only in Премиум, each can be switched off", () => {
  const ctx = sampleProposalContext({ ppkFromRub: 12_000, equipmentFromRub: 18_000 });
  const standard = buildProposalContent({ sphere: "cafe" }, ctx).design.price.extras;
  assert.deepEqual(standard.map((row) => row.key), ["ppk"]);
  assert.equal(plain(standard[0].price), "от 12 000 ₽");
  const premium = buildProposalContent({ sphere: "cafe", plan: "premium" }, ctx).design.price.extras;
  assert.deepEqual(premium.map((row) => row.key), ["equipment", "ppk"]);
  assert.equal(plain(premium[0].price), "от 18 000 ₽");
  const none = buildProposalContent({ sphere: "cafe", plan: "premium", extras: { ppk: false, equipment: false } }, ctx).design.price.extras;
  assert.deepEqual(none, []);
  assert.equal(equipmentFromRub(), 17_750, "cheapest hardware bundle («Соло»)");
});

test("comparison rows follow the tariff catalog; no forbidden word", () => {
  const design = buildProposalContent({ sphere: "cafe" }, sampleProposalContext()).design;
  const row = (label: string) => design.comparison.rows.find((item) => item.label === label)!;
  assert.deepEqual(row("Показания по фото термометра").cells.map((cell) => cell.kind), ["no", "yes"]);
  assert.deepEqual(row("Заполнение с телефона").cells.map((cell) => cell.kind), ["yes", "yes"]);
  assert.deepEqual(row("Сотрудников на одну точку").cells, [{ kind: "text", text: "до 25" }, { kind: "text", text: "до 40" }]);
  assert.ok(!JSON.stringify(design).toLowerCase().includes("бланк"));
});

test("sender block: the staff member, name order like the design, signature only for a full name", () => {
  const design = buildProposalContent(
    { sphere: "cafe", sender: { name: "Волков Денис Владимирович", position: "Генеральный директор", phone: "+7 900 000-00-00", email: "d@example.ru" } },
    sampleProposalContext(),
  ).design;
  assert.equal(design.sender.displayName, "Денис Волков");
  assert.equal(design.sender.initials, "ДВ");
  assert.equal(design.sender.position, "Генеральный директор ООО «Пример»");
  assert.equal(plain(design.sender.signature ?? ""), "Волков Д. В.");
  assert.equal(design.contact.email, "d@example.ru");
  assert.equal(senderDisplayName("Команда WeSetup"), "Команда WeSetup");
  assert.equal(senderSignature("Команда WeSetup"), null);
});

test("greeting, addressee and promo note", () => {
  const ctx = sampleProposalContext();
  const byName = buildProposalContent({ sphere: "cafe", recipientName: "Анна Сергеевна" }, ctx).design;
  assert.equal(byName.greeting, "Уважаемая Анна Сергеевна!");
  assert.equal(byName.addressee, null);
  const explicit = buildProposalContent({ sphere: "cafe", greeting: "Добрый день, коллеги!", addressee: "Генеральному директору Ивановой Анне Сергеевне", companyName: "ООО «Ромашка»" }, ctx).design;
  assert.equal(explicit.greeting, "Добрый день, коллеги!");
  assert.equal(explicit.addressee, "Генеральному директору Ивановой Анне Сергеевне");
  assert.equal(explicit.forLine, "для ООО «Ромашка»");
  const promo = buildProposalContent({ sphere: "cafe", promo: SAMPLE_PROMO_LIFETIME }, ctx).design;
  assert.match(plain(promo.price.discountNote ?? ""), /ROMASHKA10: −10 % навсегда/);
  assert.equal(promo.contact.qrCaption, "Промокод ROMASHKA10");
  // 2 990 − 10 % = 2 691.
  assert.equal(plain(promo.price.month.monthly), "2 691 ₽");
});

test("price note: points discount scale of 2026-11-05", () => {
  const design = buildProposalContent({ sphere: "cafe" }, sampleProposalContext()).design;
  assert.match(
    plain(design.price.note),
    /скидка на все точки: от 5 точек — 5 %, от 10 — 10 %, от 15 — 20 %, от 35 — 25 %, от 50 — индивидуальное предложение\./
  );
  assert.doesNotMatch(design.price.note, /от (тр|пят)[её]?х точек/);
});

test("ВИП: колонки «Премиум» и «ВИП», ряды сопровождения, та же высота таблицы", () => {
  const ctx = sampleProposalContext({ rates: { standard: { month: 2990, year: 1990 }, premium: { month: 4990, year: 3990 }, vip: { month: 12990, year: 8990 } } });
  const standard = buildProposalContent({ sphere: "cafe" }, ctx).design;
  const vip = buildProposalContent({ sphere: "cafe", plan: "vip" }, ctx).design;
  assert.equal(vip.planName, "ВИП");
  assert.equal(plain(vip.price.month.total), "12 990 ₽ в месяц");
  assert.deepEqual(vip.comparison.columns, ["Премиум", "ВИП"]);
  assert.equal(vip.comparison.current, 1);
  assert.deepEqual(vip.comparison.priceRow!.values.map(plain), ["3 990 ₽", "8 990 ₽"]);
  assert.equal(vip.comparison.rows.length, standard.comparison.rows.length);
  const row = (label: string) => vip.comparison.rows.find((item) => item.label === label)!;
  assert.deepEqual(row("Горячая линия").cells.map((cell) => cell.kind), ["no", "text"]);
  assert.deepEqual(row("Личный консультант").cells.map((cell) => cell.kind), ["no", "yes"]);
  assert.deepEqual(vip.price.extras.map((item) => item.key), ["equipment", "ppk"]);
});

// ───────────── индивидуальные цены и тексты (2026-12-04) ─────────────

const individual = (cycle: "month" | "year" = "month") => ({ cycle, tiers: [...DEFAULT_INDIVIDUAL_TIERS] });

test("individual prices: list price struck through, own price and discount per row", () => {
  const ctx = sampleProposalContext();
  const design = buildProposalContent({ sphere: "restaurant", plan: "premium", individual: individual() }, ctx).design;
  const table = design.price.individual!;
  assert.equal(design.price.title, "Индивидуальные цены для вашей сети");
  assert.deepEqual(table.columns, ["Объектов", "Обычная цена", "Ваша цена", "Скидка"]);
  assert.deepEqual(table.rows.map((row) => row.range), ["1–49", "50–99", "100–149", "150 и более"]);
  assert.deepEqual(table.rows.map((row) => plain(row.base ?? "")), ["4 990 ₽", "4 990 ₽", "4 990 ₽", "4 990 ₽"]);
  assert.deepEqual(table.rows.map((row) => plain(row.price)), ["2 299 ₽", "1 799 ₽", "1 499 ₽", "1 299 ₽"]);
  assert.deepEqual(table.rows.map((row) => plain(row.discount)), ["−54 %", "−64 %", "−70 %", "−74 %"]);
  assert.match(plain(design.price.note), /^Цена за один объект в месяц при оплате помесячно, без НДС; зависит от общего количества объектов в сети\./);
  assert.match(plain(design.price.note), /Более 40 сотрудников на объект — по согласованию\./);

  const year = buildProposalContent({ sphere: "restaurant", plan: "premium", individual: individual("year") }, ctx).design.price;
  assert.equal(plain(year.individual!.rows[0].base ?? ""), "3 990 ₽");
  assert.equal(plain(year.individual!.rows[0].discount), "−42 %");
  assert.match(plain(year.note), /при оплате за год, без НДС/);
});

test("individual price not below the list price: no strike, no discount", () => {
  const rows = buildProposalContent({ sphere: "cafe", plan: "standard", individual: individual("year") }, sampleProposalContext()).design.price.individual!.rows;
  // «Стандарт» за год — 1 990 ₽: 2 299 ₽ не скидка.
  assert.equal(rows[0].base, null);
  assert.equal(rows[0].discount, "—");
  assert.equal(plain(rows[1].base ?? ""), "1 990 ₽");
  assert.equal(plain(rows[1].discount), "−10 %");
});

test("individual prices replace promo and the public price list on the page", () => {
  const design = buildProposalContent({ sphere: "cafe", plan: "standard", individual: individual(), promo: SAMPLE_PROMO_LIFETIME }, sampleProposalContext()).design;
  assert.equal(design.price.discountNote, null);
  assert.equal(design.contact.qrCaption, "Регистрация в сервисе");
  assert.equal(design.comparison.priceRow, null);
  assert.doesNotMatch(design.disclaimer, /pricing/);
  assert.match(plain(design.disclaimer), /^Предложение не является публичной офертой\. Цены на /);
});

test("without individual prices the price table and comparison stay as before", () => {
  const design = buildProposalContent({ sphere: "cafe" }, sampleProposalContext()).design;
  assert.equal(design.price.individual, null);
  assert.equal(design.price.title, "Стоимость за одну точку");
  assert.ok(design.comparison.priceRow);
  assert.match(design.disclaimer, /wesetup\.ru\/pricing/);
});

test("«Что входит в «Премиум»»: owner's list by default, custom list as given, only for Premium", () => {
  const ctx = sampleProposalContext();
  const premium = buildProposalContent({ sphere: "cafe", plan: "premium" }, ctx).design;
  assert.equal(premium.included?.title, "Что входит в «Премиум»");
  assert.deepEqual(premium.included?.items, [...PREMIUM_INCLUDED_DEFAULT]);
  const custom = buildProposalContent({ sphere: "cafe", plan: "premium", included: ["Первый пункт", "Второй пункт"] }, ctx).design;
  assert.deepEqual(custom.included?.items, ["Первый пункт", "Второй пункт"]);
  assert.equal(buildProposalContent({ sphere: "cafe", plan: "standard" }, ctx).design.included, null);
  assert.equal(buildProposalContent({ sphere: "cafe", plan: "vip" }, ctx).design.included, null);
});

test("intro: «О сервисе» by sphere or as edited, then one sentence about prices", () => {
  const ctx = sampleProposalContext();
  const cafe = buildProposalContent({ sphere: "cafe" }, ctx).design;
  assert.equal(cafe.lead[0], proposalAboutDefault(true));
  assert.equal(cafe.lead[1], "Стоимость, состав тарифа и порядок подключения приведены ниже.");
  assert.equal(buildProposalContent({ sphere: "beauty" }, ctx).design.lead[0], proposalAboutDefault(false));
  const edited = buildProposalContent({ sphere: "cafe", about: "  Наш текст   о сервисе. ", individual: individual() }, ctx).design;
  assert.equal(edited.lead[0], "Наш текст о сервисе.");
  assert.equal(edited.lead[1], "Для вашей сети мы подготовили индивидуальные цены — они зависят от количества объектов.");
  const single = buildProposalContent({ sphere: "cafe", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 1500 }] } }, ctx).design;
  assert.equal(single.lead[1], "Для вашей сети мы подготовили индивидуальную цену.");
  assert.doesNotMatch(JSON.stringify(edited), /ниже\s+не/i);
});

// ───────────── сумма на сеть, срок цен, одно слово (2026-12-04, вторая часть) ─────────────

test("network line: the owner's 120 objects at Премиум помесячно; no objects or a regular KP — none", () => {
  const ctx = sampleProposalContext();
  const owner = buildProposalContent({ sphere: "restaurant", plan: "premium", individual: { ...individual(), objects: 120 } }, ctx).design;
  assert.equal(owner.price.network, `Для 120 объектов: было ${rub(598800)} в месяц, стало ${rub(179880)}, экономия ${rub(418920)}.`);
  // За год сравнивается с месяцем при оплате за год (3 990 ₽).
  const year = buildProposalContent({ sphere: "restaurant", plan: "premium", individual: { ...individual("year"), objects: 120 } }, ctx).design;
  assert.equal(year.price.network, `Для 120 объектов: было ${rub(478800)} в месяц, стало ${rub(179880)}, экономия ${rub(298920)}.`);
  assert.equal(buildProposalContent({ sphere: "restaurant", plan: "premium", individual: individual() }, ctx).design.price.network, null);
  assert.equal(buildProposalContent({ sphere: "restaurant", plan: "premium" }, ctx).design.price.network, null);
});

test("validity line: «Цены действуют до …» for an individual and a regular KP; absent — none", () => {
  const ctx = sampleProposalContext();
  const line = "Цены действуют до 31 декабря 2026 г.";
  assert.equal(plain(buildProposalContent({ sphere: "cafe", plan: "premium", individual: individual(), validUntil: "2026-12-31" }, ctx).design.price.validUntil ?? ""), line);
  assert.equal(plain(buildProposalContent({ sphere: "cafe", validUntil: "2026-12-31" }, ctx).design.price.validUntil ?? ""), line);
  assert.equal(buildProposalContent({ sphere: "cafe", plan: "premium", individual: individual() }, ctx).design.price.validUntil, null);
  assert.equal(buildProposalContent({ sphere: "cafe" }, ctx).design.price.validUntil, null);
  assert.equal(buildProposalContent({ sphere: "cafe", validUntil: "2026-02-30" }, ctx).design.price.validUntil, null);
});

test("single price row: the note does not say the price depends on the number of objects", () => {
  const ctx = sampleProposalContext();
  const one = buildProposalContent({ sphere: "cafe", plan: "premium", individual: { cycle: "year", tiers: [{ from: 1, priceRub: 1500 }] } }, ctx).design;
  assert.match(plain(one.price.note), /^Цена за один объект в месяц при оплате за год, без НДС\. /);
  assert.doesNotMatch(one.price.note, /зависит от общего количества объектов/);
  const two = buildProposalContent({ sphere: "cafe", plan: "premium", individual: { cycle: "month", tiers: [{ from: 1, priceRub: 1500 }, { from: 50, priceRub: 1200 }] } }, ctx).design;
  assert.match(plain(two.price.note), /зависит от общего количества объектов в сети/);
});

test("one word per KP: an individual KP says «объект» everywhere, a regular one keeps «точка»", () => {
  const ctx = sampleProposalContext();
  for (const plan of ["standard", "premium", "vip"] as const) {
    const design = buildProposalContent({ sphere: "cafe", plan, individual: { ...individual(), objects: 120 }, validUntil: "2026-12-31" }, ctx).design;
    const { seller: _seller, ...texts } = design;
    assert.doesNotMatch(JSON.stringify(texts), /точк/i, plan);
    assert.ok(design.comparison.rows.some((row) => row.label === "Сотрудников на один объект"), plan);
  }
  const regular = buildProposalContent({ sphere: "cafe" }, ctx).design;
  assert.ok(regular.comparison.rows.some((row) => row.label === "Сотрудников на одну точку"));
  const vip = buildProposalContent({ sphere: "cafe", plan: "vip" }, ctx).design;
  assert.ok(vip.comparison.rows.some((row) => row.label === "Сотрудников на одну точку"));
});

test("price amounts as numbers: the same as the formatted month and year totals, discounts included", () => {
  const ctx = sampleProposalContext();
  for (const plan of ["standard", "premium", "vip"] as const) {
    const design = buildProposalContent({ sphere: "cafe", plan }, ctx).design;
    assert.equal(plain(`${rub(design.price.month.totalRub)} в месяц`), plain(design.price.month.total), plan);
    assert.equal(plain(`${rub(design.price.year.totalRub)} за год`), plain(design.price.year.total), plan);
  }
  const full = buildProposalContent({ sphere: "cafe" }, ctx).design;
  const promo = buildProposalContent({ sphere: "cafe", promo: SAMPLE_PROMO_LIFETIME }, ctx).design;
  assert.ok(promo.price.year.totalRub < full.price.year.totalRub, "promo lowers the yearly amount");
  assert.equal(plain(`${rub(promo.price.year.totalRub)} за год`), plain(promo.price.year.total));
});

test("network totals: the numbers behind the network line; none without objects or individual prices", () => {
  const ctx = sampleProposalContext();
  const individual = { cycle: "month" as const, tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 };
  const design = buildProposalContent({ sphere: "restaurant", plan: "premium", individual }, ctx).design;
  const expected = individualNetworkTotals(individual, ctx.rates!.premium.month);
  assert.ok(expected);
  assert.deepEqual(design.price.networkTotals, expected);
  assert.ok(plain(design.price.network ?? "").includes(plain(rub(expected.afterRub))), "the line shows the same total");
  const noObjects = buildProposalContent({ sphere: "restaurant", plan: "premium", individual: { ...individual, objects: null } }, ctx).design;
  assert.equal(noObjects.price.networkTotals, null);
  assert.equal(buildProposalContent({ sphere: "restaurant" }, ctx).design.price.networkTotals, null);
});

