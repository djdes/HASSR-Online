import { SUMMER_FREEZE_TERM } from "@/lib/plan-catalog";

import {
  SETUP_TRUST_NOTE,
  guillemets,
  setupPrices,
  setupSigner,
  type SetupPrices,
  type SetupSigner,
  type SetupSheetInput,
} from "./sheets-setup";

/**
 * КП «Email» (2026-12-11, владелец: «по схеме, похожей на письмо NATMALL») —
 * само письмо и есть предложение: фото сверху на синем блоке с заголовком и
 * кнопкой, вопрос «Что вы теряете…» пунктами 01–04, цена крупно с зачёркнутой
 * ценой прайса, бонус, «Сколько стоит…» плашками и карточка контакта с фото.
 * Тексты здесь, вёрстка письма — `email-setup.ts`, веб-версия —
 * `proposal-email-view.tsx`. Те же тексты — «Подробная V2» (2026-12-11): два листа A4
 * в стиле письма (`renderFull2Pdf`); она же — PDF-копия письма «Email».
 */

export type ProposalEmailSheet = {
  kind: "email";
  date: string;
  kicker: string;
  /** Адресат справа на бланке «Подробной V2». */
  addressBlock: string[];
  greeting: string;
  /** Вступление под обращением (в письме — текст окна, если он есть). */
  intro: string;
  hero: { title: string; lead: string; cta: string };
  trust: string;
  question: { title: string; items: Array<{ title: string; text: string }> };
  offer: {
    kicker: string;
    title: string;
    /** Зачёркнутая цена прайса или null. */
    old: string | null;
    percent: string | null;
    /** «от 1 299 ₽» или «2 299 ₽». */
    price: string;
    unit: string;
    /** Диапазоны цен строками: «1–49 объектов — 2 299 ₽». */
    tiers: string[];
    note: string;
    footnote: string | null;
    cta: string;
  };
  /** Условия пунктами (оплата, что входит, «заморозка») — на листе «Подробной V2». */
  terms: string[];
  /** Бонус «Заморозка» на лето; null — выключен в окне «КП для …». */
  bonus: { kicker: string; title: string; text: string } | null;
  losses: { title: string; items: string[] };
  contact: { title: string; lead: string };
  signer: SetupSigner;
};

const NBSP = " ";

function offerOf(prices: SetupPrices, individual: boolean, companyName: string | null, validUntil: string | null): ProposalEmailSheet["offer"] {
  const current = prices.tiles.find((tile) => tile.current) ?? null;
  // Клиенту назначен диапазон — его цена; нет — самая низкая «от».
  const main = current ?? prices.tiles.reduce((low, tile) => (priceValue(tile.price) < priceValue(low.price) ? tile : low), prices.tiles[0]);
  const company = companyName ? guillemets(companyName) : null;
  return {
    kicker: "Откладывать переход — значит рисковать на каждой проверке",
    title: individual ? (company ? `Индивидуальная цена для ${company}` : "Индивидуальная цена для вашей сети") : prices.title,
    old: main.old,
    percent: main.percent,
    price: current ? main.price : `от${NBSP}${main.price}`,
    unit: individual ? "за объект в месяц" : "за точку в месяц",
    tiers: prices.tiles.map((tile) => `${tile.label} — ${tile.price}`),
    note: validUntil ?? agreedLine(prices) ?? (individual ? "Цена за объект в месяц, без НДС" : "Цена по прайсу wesetup.ru при оплате за год"),
    footnote: prices.footnote,
    cta: "Принять предложение",
  };
}

/** «Индивидуально согласовано для …» и комментарий окна через тире; ни того ни другого — null. */
function agreedLine(prices: SetupPrices): string | null {
  const parts = [prices.agreed, prices.agreedNote].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" — ") : null;
}

/** «2 299 ₽» → 2299. */
function priceValue(price: string): number {
  return Number(price.replace(/[^\d]/g, "")) || 0;
}

export function buildEmailSheet(input: Omit<SetupSheetInput, "layout">): ProposalEmailSheet {
  const { design, individual } = input;
  const company = input.companyName ? guillemets(input.companyName) : null;
  const prices = setupPrices(design, individual, input.rates, input.companyName, input.freeze !== false);
  return {
    kind: "email",
    date: input.date,
    kicker: "Коммерческое предложение",
    addressBlock: input.addressBlock,
    greeting: design.greeting,
    intro: company
      ? `Направляем предложение для ${company} — коротко о главном и индивидуальная цена ниже.`
      : "Направляем предложение по электронному ХАССП — коротко о главном и цена ниже.",
    hero: {
      title: "СЕТАП — Ваш электронный ХАССП",
      lead: "Журналы, ППК и документы ХАССП — в одном окне. Сотрудники заполняют журналы по QR с телефона, инспектор видит всё по одному QR-коду, а вы — исполнение по каждому объекту.",
      cta: "Открыть предложение",
    },
    trust: SETUP_TRUST_NOTE,
    question: {
      title: "Что вы теряете, оставаясь на бумаге?",
      items: [
        { title: "Часы технолога", text: "на заполнение, сверку и поиск бумажных журналов" },
        { title: "Спокойствие на проверке", text: "пропуск в журнале или просроченная медкнижка — повод для штрафа" },
        { title: "Контроль по объектам", text: "без выезда не видно, где журнал не заполнен" },
        { title: "Актуальность документов", text: "ППК и документы ХАССП устаревают и теряются" },
      ],
    },
    offer: offerOf(prices, Boolean(individual && individual.tiers.length), input.companyName, design.price.validUntil),
    terms: prices.terms,
    bonus:
      input.freeze === false
        ? null
        : {
            kicker: "+ дополнительный бонус",
            title: "«Заморозка» на лето",
            text: `${SUMMER_FREEZE_TERM} — без оплаты за простой. Поддержка, инструкции и обучение сотрудников — включены.`,
          },
    losses: {
      title: "Сколько стоит проверка без системы?",
      items: [
        "Штрафы за пропуски в журналах",
        "Просроченные медкнижки сотрудников",
        "Документы ХАССП, которые не найти в день проверки",
        "Часы технолога на бумажную рутину",
      ],
    },
    contact: { title: "Связаться с нами", lead: "чтобы подключить объекты и зафиксировать условия." },
    signer: setupSigner(design),
  };
}
