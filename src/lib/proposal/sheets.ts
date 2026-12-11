import { JOURNALS_TOTAL } from "@/lib/journal-catalog";
import { POINTS_DISCOUNT_LINE, SUMMER_FREEZE_TERM } from "@/lib/plan-catalog";
import { pluralRu } from "@/lib/plural-ru";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

import type { ProposalDesign } from "./design";
import { individualTierFor, tierRangeLabel, type ProposalIndividual, type ProposalTier } from "./individual";
import { formatProposalRub as rub } from "./price";
import { buildEmailSheet, type ProposalEmailSheet } from "./sheets-email";
import { buildSetupSheet, guillemets, type ProposalSetupSheet } from "./sheets-setup";
import { capitalize, type ProposalSphereCopy } from "./spheres";
import type { ProposalLayout } from "./types";
import { DEFAULT_PLAN_RATES, type PlanRates } from "@/lib/tariff-plans";

/** Индивидуальное условие платных тарифов (2026-12-10) — в цене каждого листа. */
const FREEZE = `${SUMMER_FREEZE_TERM}.`;

/**
 * Тексты трёх новых вариантов КП (2026-12-05, спека kp-variants): «Коротко»,
 * «Вопросы и ответы», «Письмо». Чистые функции: числа — из `design`
 * (тарифы, промокод или акция, индивидуальные цены, сумма на сеть), обещания —
 * только проверенные (QR на месте и запись с именем, напоминание руководителю,
 * журналы по форме СанПиН для проверки, «устанавливать ничего не нужно»,
 * 14 дней бесплатно без карты, ссылка на СанПиН 2.3/2.4.4282-26 — только у
 * пищевых сфер). PDF и веб-версия рисуют эти же строки.
 *
 * Главное в пунктах, ответах и письме помечено «**…**» (2026-12-05): PDF
 * рисует это жирным (`PdfSheet.para`), веб-версия — `<strong>`.
 *
 * Одно слово на лист: с индивидуальными ценами — «объект», иначе «точка».
 */

/** Лесенка цен: `range` — «1–49», `label` — со словом: «1–49 объектов» (плитки PDF и веб-версии). */
export type SheetLadder = { caption: string; steps: Array<{ range: string; label: string; price: string; current: boolean }> };

export type SheetPrice = { label: string; amount: string; unit: [string, string]; note: string | null };

export type ProposalShortSheet = {
  kind: "short";
  kicker: string;
  date: string;
  addressee: string | null;
  headline: [string, string];
  sub: string;
  price: SheetPrice;
  ladder: SheetLadder | null;
  validUntil: string | null;
  discountNote: string | null;
  extras: string | null;
  bullets: [string, string, string, string];
  cta: { title: string; pdfText: string; webText: string };
  promoLine: string | null;
};

export type ProposalFaqSheet = {
  kind: "faq";
  kicker: string;
  date: string;
  title: string;
  subtitle: string;
  addressee: string | null;
  intro: string;
  questions: Array<{ q: string; a: string }>;
  price: {
    title: string;
    table: null | {
      columns: [string, string, string, string];
      rows: Array<{ label: string; monthly: string; saving: string; total: string; best: boolean }>;
    };
    ladder: SheetLadder | null;
    network: string | null;
    note: string;
  };
  validUntil: string | null;
  discountNote: string | null;
  extras: string | null;
  steps: { title: string; items: Array<{ title: string; text: string }> };
  promoLine: string | null;
};

export type ProposalLetterSheet = {
  kind: "letter";
  date: string;
  kicker: string;
  /** Адресат справа: должность, компания, ФИО (как в деловом письме). */
  addressBlock: string[];
  greeting: string;
  paragraphs: [string, string, string];
  /** Абзац цены строками; первая — выделенная. */
  price: Array<{ text: string; strong: boolean }>;
  closing: { pdf: string; web: string };
  regards: string;
  ps: string;
  promoLine: string | null;
};

export type ProposalSheet = ProposalShortSheet | ProposalFaqSheet | ProposalLetterSheet | ProposalSetupSheet | ProposalEmailSheet;

export type ProposalSheetInput = {
  layout: Exclude<ProposalLayout, "detailed">;
  design: ProposalDesign;
  dateLabel: string;
  companyName: string | null;
  copy: ProposalSphereCopy;
  individual: ProposalIndividual | null;
  invoiceReady: boolean;
  promoCode: string | null;
  /** Цены тарифов — зачёркнутые цены прайса в «Подробной», «Кратком», «Холодной рассылке». */
  rates?: PlanRates;
  /** «Заморозка» на лето в листах СЕТАП (окно «КП для …», 2026-12-11); false — без неё. */
  freeze?: boolean;
};

const NBSP = " ";

const EXTRA_LABELS: Record<"ppk" | "equipment", string> = {
  ppk: "разработка программы производственного контроля",
  equipment: "датчики температуры с установкой",
};

function journalsCount(): string {
  return `${JOURNALS_TOTAL} ${pluralRu(JOURNALS_TOTAL, "журнал", "журнала", "журналов")}`;
}

function trialDays(): string {
  return `${TRIAL_DAYS}${NBSP}${pluralRu(TRIAL_DAYS, "день", "дня", "дней")}`;
}

function pointsDiscount(): string {
  return POINTS_DISCOUNT_LINE.replace(/ %/g, `${NBSP}%`);
}

function journalsKind(copy: ProposalSphereCopy): string {
  return copy.food ? "ХАССП и СанПиН" : "СанПиН";
}

function extrasLine(design: ProposalDesign): string | null {
  if (design.price.extras.length === 0) return null;
  return `Отдельно: ${design.price.extras.map((extra) => `${EXTRA_LABELS[extra.key]} — ${extra.price}`).join("; ")}.`;
}

function cycleText(individual: ProposalIndividual): string {
  return individual.cycle === "year" ? "при оплате за год" : "при оплате помесячно";
}

/** Каждая следующая строка дешевле предыдущей — можно сказать «чем больше, тем ниже». */
function falling(tiers: readonly ProposalTier[]): boolean {
  return tiers.length > 1 && tiers.every((tier, index) => index === 0 || tier.priceRub < tiers[index - 1].priceRub);
}

/** «Для 120 объектов» — родительный падеж после «Для». */
function objectsGen(count: number): string {
  return `${count} ${pluralRu(count, "объекта", "объектов", "объектов")}`;
}

/** «1–49 объектов», «2–4 объекта», «150 и более объектов» — слово по последнему числу диапазона. */
function stepLabel(range: string): string {
  if (range.endsWith("и более")) return `${range} объектов`;
  const last = Number(range.split("–").pop());
  return `${range} ${pluralRu(last, "объект", "объекта", "объектов")}`;
}

/** Лесенка цен; `single` — показать и единственную строку (в «Вопросах» цена больше нигде не видна). */
function ladderOf(individual: ProposalIndividual, single: boolean): SheetLadder | null {
  const tiers = individual.tiers;
  if (tiers.length === 0 || (tiers.length === 1 && !single)) return null;
  const current = individual.objects ? individualTierFor(tiers, individual.objects) : null;
  const caption =
    tiers.length === 1
      ? "Цена за объект в месяц:"
      : falling(tiers)
        ? "Чем больше объектов в сети, тем ниже цена за каждый:"
        : "Цена за объект в месяц по числу объектов в сети:";
  return {
    caption,
    steps: tiers.map((tier, index) => {
      const range = tierRangeLabel(tiers, index);
      return { range, label: stepLabel(range), price: rub(tier.priceRub), current: current?.from === tier.from };
    }),
  };
}

/** Сумма на сеть строками; экономии нет (цена не ниже прайса) — `saving` null. */
function networkOf(design: ProposalDesign): { objects: number; before: string; after: string; saving: string | null } | null {
  const totals = design.price.networkTotals;
  if (!totals) return null;
  return {
    objects: totals.objects,
    before: rub(totals.beforeRub),
    after: rub(totals.afterRub),
    saving: totals.afterRub < totals.beforeRub ? rub(totals.beforeRub - totals.afterRub) : null,
  };
}

function dateLine(dateLabel: string): string {
  return `${dateLabel}${NBSP}г.`;
}

function promoLine(code: string | null): string | null {
  return code ? `Промокод ${code}` : null;
}

// ───────────────────────────── «Коротко» ─────────────────────────────

function shortPrice(design: ProposalDesign, individual: ProposalIndividual | null): SheetPrice {
  if (!individual) {
    const { month, year } = design.price;
    return {
      label: `Тариф «${design.planName}» · при оплате за год`,
      amount: year.monthly,
      unit: ["в месяц", "за одну точку"],
      note: `или ${month.monthly} в месяц при помесячной оплате · ${year.total}${year.saving !== "—" ? `, экономия ${year.saving}` : ""}. ${FREEZE}`,
    };
  }
  const label = `Ваша цена для сети · тариф «${design.planName}» · ${cycleText(individual)}`;
  const tiers = individual.tiers;
  const network = networkOf(design);
  if (individual.objects && network) {
    const objects = individual.objects;
    return {
      label,
      amount: rub(individualTierFor(tiers, objects).priceRub),
      unit: ["в месяц", `за объект · ${objects} ${pluralRu(objects, "объект", "объекта", "объектов")} в сети`],
      note: `${
        network.saving ? `Вся сеть — ${network.after} в месяц вместо ${network.before}, экономия ${network.saving}.` : `Вся сеть — ${network.after} в месяц.`
      } ${FREEZE}`,
    };
  }
  const lowest = Math.min(...tiers.map((tier) => tier.priceRub));
  return { label, amount: tiers.length > 1 ? `от ${rub(lowest)}` : rub(tiers[0].priceRub), unit: ["в месяц", "за один объект"], note: FREEZE };
}

function buildShort(input: ProposalSheetInput): ProposalShortSheet {
  const { design, copy, individual } = input;
  return {
    kind: "short",
    kicker: design.forLine ? `Предложение ${design.forLine}` : "Коммерческое предложение",
    date: dateLine(input.dateLabel),
    addressee: design.addressee,
    headline: [`Журналы ${journalsKind(copy)} —`, "в телефоне сотрудников"],
    sub: "Сотрудники отмечают сделанное с телефона, а вы сразу видите, что не сделано.",
    price: shortPrice(design, individual),
    ladder: individual ? ladderOf(individual, false) : null,
    validUntil: design.price.validUntil,
    discountNote: design.price.discountNote,
    extras: extrasLine(design),
    bullets: [
      `**${journalsCount()}** в одном сервисе — включаете нужные`,
      "**QR-код на месте**: отсканировал телефоном — заполнил",
      "Не заполнили журнал — **руководителю придёт напоминание**",
      "Для проверки — **журналы по форме СанПиН** на печать",
    ],
    cta: {
      title: `Попробуйте ${trialDays()} бесплатно`,
      pdfText: "Карта не нужна: отсканируйте QR-код или свяжитесь со мной — помогу подключиться.",
      webText: "Карта не нужна. Нажмите кнопку или свяжитесь со мной — помогу подключиться.",
    },
    promoLine: promoLine(input.promoCode),
  };
}

// ───────────────────────────── «Вопросы и ответы» ─────────────────────────────

function buildFaq(input: ProposalSheetInput): ProposalFaqSheet {
  const { design, copy, individual } = input;
  const who = capitalize(copy.who);
  const how =
    copy.qr === "poster" && copy.poster
      ? `${copy.poster.place} ${who} сканирует его телефоном — открывается форма журнала. ${copy.poster.entry}`
      : `На холодильнике — QR-наклейка. ${who} сканирует её телефоном и вносит температуру — запись встаёт в журнал с именем того, кто заполнял.`;
  const questions = [
    { q: "Что это такое?", a: `Электронные журналы ${journalsKind(copy)}: **${journalsCount()} в одном сервисе** вместо бумажных папок.` },
    { q: "Как это работает?", a: how },
    copy.food
      ? { q: "А так можно?", a: "Да. СанПиН 2.3/2.4.4282-26 **прямо разрешает** вести журналы в электронном виде." }
      : { q: "Нужно что-то устанавливать?", a: "Нет. Сотрудник **наводит камеру телефона на QR-код** — открывается форма журнала." },
    { q: "А если кто-то забудет?", a: "Руководителю придёт **напоминание в Telegram и на почту**. Пропуск видно до проверки, а не на ней." },
    { q: "Что показать проверяющему?", a: "**Журналы по форме СанПиН** — на печать или по QR-коду для просмотра без входа в сервис." },
    { q: "А если не подойдёт?", a: `Первые **${trialDays()} — бесплатно и без карты**. Не подойдёт — просто не продлевайте.` },
  ];
  const network = networkOf(design);
  const { month, year } = design.price;
  const price: ProposalFaqSheet["price"] = individual
    ? {
        title: "Сколько стоит?",
        table: null,
        ladder: ladderOf(individual, true),
        network: network
          ? network.saving
            ? `Для ${objectsGen(network.objects)} — ${network.after} в месяц вместо ${network.before}, экономия ${network.saving}.`
            : `Для ${objectsGen(network.objects)} — ${network.after} в месяц.`
          : null,
        note: `Цена за объект в месяц ${cycleText(individual)}, без НДС. ${FREEZE}`,
      }
    : {
        title: "Сколько стоит?",
        table: {
          columns: ["Как платить", "В месяц", "Экономия", "К оплате"],
          rows: [
            { label: "Помесячно", monthly: month.monthly, saving: "—", total: month.total, best: false },
            { label: "Сразу за год", monthly: year.monthly, saving: year.saving, total: year.total, best: true },
          ],
        },
        ladder: null,
        network: null,
        note: `Цена за одну точку (один адрес), без НДС. Скидка на все точки: ${pointsDiscount()}. ${FREEZE}`,
      };
  return {
    kind: "faq",
    kicker: `Коммерческое предложение · тариф «${design.planName}»`,
    date: dateLine(input.dateLabel),
    title: `${questions.length} ${pluralRu(questions.length, "вопрос", "вопроса", "вопросов")} перед подключением`,
    subtitle: design.forLine ? `СЕТАП ${design.forLine}` : "СЕТАП — электронные журналы",
    addressee: design.addressee,
    intro: `${greetingLead(design.greeting)} Мы собрали короткие ответы на вопросы, которые обычно задают перед подключением.`,
    questions,
    price,
    validUntil: design.price.validUntil,
    discountNote: design.price.discountNote,
    extras: extrasLine(design),
    steps: {
      title: "Как начать?",
      items: [
        { title: "Попробуйте", text: `${trialDays()} бесплатно.` },
        { title: "Договор", text: "По ЭДО или сканами." },
        { title: "Оплата", text: input.invoiceReady ? "По счёту, за месяц или за год." : "Картой, за месяц или за год." },
        { title: "Доступ", text: "1 рабочий день после оплаты." },
      ],
    },
    promoLine: promoLine(input.promoCode),
  };
}

/** Обращение в начале абзаца: без знака в конце — с «!», иначе оно сольётся со следующей фразой. */
function greetingLead(greeting: string): string {
  const text = greeting.trim().replace(/[\s,;:—–-]+$/u, "");
  return /[.!?…]$/u.test(text) ? text : `${text}!`;
}

// ───────────────────────────── «Письмо» ─────────────────────────────

/** Слово ФИО: с заглавной, двойная фамилия — через дефис («Римскому-Корсакову»). */
const NAME_WORD = /^[А-ЯЁ][а-яё]+(?:-[А-ЯЁа-яё][а-яё]+)*$/;

/**
 * «Генеральному директору Куликовой Виктории Викторовне» → должность и ФИО: ФИО — до трёх слов
 * с заглавной в конце, всё левее — должность (и компания), в том числе из одного слова
 * («Директору», «Руководителю» — так окно заполняет адресата из ЕГРЮЛ). Одни имена
 * («Иванову Ивану Ивановичу») или ни одного — одной строкой.
 */
function splitAddressee(text: string): string[] {
  const words = text.split(/\s+/);
  let cut = words.length;
  while (cut > 0 && words.length - cut < 3 && NAME_WORD.test(words[cut - 1])) cut -= 1;
  if (cut === 0 || cut === words.length) return [text];
  return [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
}

/** Адресат письма справа: должность, компания, ФИО; компания уже в строке адресата — не повторяется. */
export function letterAddressBlock(addressee: string | null, companyName: string | null): string[] {
  const company = companyName?.trim() || null;
  const text = addressee?.trim() || null;
  if (!text) return company ? [company] : [];
  const lines = splitAddressee(text);
  if (!company || text.includes(company)) return lines;
  return lines.length === 2 ? [lines[0], company, lines[1]] : [...lines, company];
}

function letterPrice(design: ProposalDesign, individual: ProposalIndividual | null): ProposalLetterSheet["price"] {
  const lines: ProposalLetterSheet["price"] = [];
  if (individual) {
    const prices = individual.tiers.map((tier) => tier.priceRub);
    const lowest = Math.min(...prices);
    const highest = Math.max(...prices);
    lines.push({
      strong: true,
      text:
        lowest !== highest
          ? `Для вашей сети — индивидуальные цены: от ${rub(lowest)} до ${rub(highest)} за объект в месяц ${cycleText(individual)}.`
          : `Для вашей сети — индивидуальная цена: ${rub(lowest)} за объект в месяц ${cycleText(individual)}.`,
    });
    const network = networkOf(design);
    if (network) {
      lines.push({
        strong: false,
        text: network.saving
          ? `Для ${objectsGen(network.objects)} это ${network.after} в месяц вместо ${network.before} — экономия ${network.saving}.`
          : `Для ${objectsGen(network.objects)} это ${network.after} в месяц.`,
      });
    } else if (falling(individual.tiers)) {
      lines.push({ strong: false, text: "Чем больше объектов в сети, тем ниже цена за каждый." });
    }
  } else {
    const { month, year } = design.price;
    lines.push({
      strong: true,
      text: `Стоимость — ${year.monthly} в месяц за точку при оплате за год, это около ${rub(Math.round(year.totalRub / 365))} в день.`,
    });
    lines.push({ strong: false, text: `При помесячной оплате — ${month.monthly} в месяц. Скидка на все точки: ${pointsDiscount()}.` });
  }
  if (design.price.validUntil) lines.push({ strong: false, text: design.price.validUntil });
  if (design.price.discountNote) lines.push({ strong: false, text: design.price.discountNote });
  const extras = extrasLine(design);
  if (extras) lines.push({ strong: false, text: extras });
  lines.push({ strong: false, text: FREEZE });
  return lines;
}

function buildLetter(input: ProposalSheetInput): ProposalLetterSheet {
  const { design, copy, individual } = input;
  const scenario =
    copy.qr === "poster"
      ? "QR-плакат висит на рабочем месте, сотрудник сканирует его и вносит запись — она встаёт в журнал с именем того, кто заполнял."
      : "на холодильнике висит QR-наклейка, сотрудник сканирует её и вносит температуру — запись встаёт в журнал с именем того, кто заполнял.";
  const trial = `**Первые ${trialDays()} — бесплатно и без карты**: зарегистрироваться можно по`;
  const help = "Если удобнее, ответьте на это письмо или позвоните мне — помогу всё настроить.";
  return {
    kind: "letter",
    date: dateLine(input.dateLabel),
    kicker: "Коммерческое предложение",
    addressBlock: letterAddressBlock(design.addressee, input.companyName),
    greeting: design.greeting,
    paragraphs: [
      // С индивидуальными ценами лист — про сеть и «объекты»: у фастфуда `your` — «вашей точки».
      `Коротко расскажу, как СЕТАП упростит журналы ${individual ? "вашей сети" : copy.your}.`,
      `Бумажные журналы легко забыть заполнить или потерять, а перед проверкой их приходится разыскивать и дописывать. В СЕТАП **журналы ${journalsKind(copy)} ведутся в телефоне**: ${scenario} Не заполнили журнал — **руководителю придёт напоминание** в Telegram и на почту.`,
      `Перед проверкой ничего не нужно искать: журналы по форме СанПиН **печатаются из сервиса** или открываются по QR-коду без входа.${
        copy.food ? " Вести их в электронном виде прямо разрешает СанПиН 2.3/2.4.4282-26." : ""
      }`,
    ],
    price: letterPrice(design, individual),
    closing: { pdf: `${trial} QR-коду ниже. ${help}`, web: `${trial} кнопке ниже. ${help}` },
    regards: "С уважением,",
    ps: individual
      ? "Начать можно с нескольких объектов, а остальные подключить, когда убедитесь, что это удобно."
      : "Начать можно с одной точки, а остальные подключить, когда убедитесь, что это удобно.",
    promoLine: promoLine(input.promoCode),
  };
}

export function buildProposalSheet(input: ProposalSheetInput): ProposalSheet {
  if (input.layout === "short") return buildShort(input);
  if (input.layout === "faq") return buildFaq(input);
  // «Email» и «Подробная V2» (2026-12-11) — одни тексты: письмо и два листа в его стиле.
  if (input.layout === "email" || input.layout === "full2") {
    return buildEmailSheet({
      design: input.design,
      date: dateLine(input.dateLabel),
      companyName: input.companyName,
      addressBlock: letterAddressBlock(input.design.addressee, input.companyName ? guillemets(input.companyName) : null),
      copy: input.copy,
      individual: input.individual,
      rates: input.rates ?? DEFAULT_PLAN_RATES,
      freeze: input.freeze,
    });
  }
  if (input.layout === "full" || input.layout === "brief" || input.layout === "cold") {
    return buildSetupSheet({
      layout: input.layout,
      design: input.design,
      date: dateLine(input.dateLabel),
      companyName: input.companyName,
      addressBlock: letterAddressBlock(input.design.addressee, input.companyName ? guillemets(input.companyName) : null),
      copy: input.copy,
      individual: input.individual,
      rates: input.rates ?? DEFAULT_PLAN_RATES,
      freeze: input.freeze,
    });
  }
  return buildLetter(input);
}
