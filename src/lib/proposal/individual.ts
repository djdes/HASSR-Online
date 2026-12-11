/**
 * Индивидуальные условия КП для сети (владелец, 2026-12-04): цена за объект
 * в месяц по количеству объектов, наша обычная цена — зачёркнутой рядом, и
 * тексты листа, которые правят в окне «КП для …» карточки клиента.
 *
 * Чистый модуль без сервера и базы: его читают и окно ROOT (живая проверка
 * строк и скидки), и схема API, и сборка листа (`design.ts`).
 */

import { pluralRu } from "@/lib/plural-ru";
import { isPaidTier, type BillingCycle, type PaidTier } from "@/lib/tariff-plans";

export type ProposalTier = {
  /** С какого количества объектов действует цена (первая строка — с 1). */
  from: number;
  /** Цена за один объект в месяц, ₽. */
  priceRub: number;
};

/**
 * Зачёркнутая цена на плитках КП СЕТАП (2026-12-11, владелец: «максимум возможностей
 * по ценам»): прайс за объект при N объектах (оплата за год), своя цена или без неё.
 */
export type ProposalCompare = { kind: "price"; objects: number } | { kind: "custom"; rub: number } | { kind: "none" };

export type ProposalIndividual = {
  /** С какой ценой прайса сравниваем: помесячная оплата или месяц при оплате за год. */
  cycle: "month" | "year";
  tiers: ProposalTier[];
  /** Сколько объектов у клиента — для строки «Для N объектов: было …, стало …». */
  objects?: number | null;
  /*
   * Вид блока цен КП СЕТАП (2026-12-11, окно «КП для …»). Хранятся только
   * отличные от умолчания значения — прежние КП и записи не меняются.
   */
  /** Зачёркнутая цена; нет — прайс при 150 объектах (`SETUP_COMPARE_OBJECTS`). */
  compare?: ProposalCompare;
  /** Последняя строка — «до N объектов» вместо «… и более» (у клиента их немного). */
  to?: number;
  /** Подзаголовок блока цен; "" — без подзаголовка; нет — по умолчанию. */
  note?: string;
  /** false — без плашки «Индивидуально согласовано для …». */
  agreed?: false;
  /** Комментарий рядом с плашкой: на каких условиях согласовано. */
  agreedNote?: string;
  /** false — без пункта об оплате («Постоплата» / «Оплата за год»). */
  postpay?: false;
};

/** Пример владельца: 1–49 объектов — 2 299 ₽, 50–99 — 1 799 ₽, 100–149 — 1 499 ₽, от 150 — 1 299 ₽. */
export const DEFAULT_INDIVIDUAL_TIERS: readonly ProposalTier[] = [
  { from: 1, priceRub: 2299 },
  { from: 50, priceRub: 1799 },
  { from: 100, priceRub: 1499 },
  { from: 150, priceRub: 1299 },
];

/** Строк в таблице цен — столько помещается на лист вместе с остальным. */
export const MAX_INDIVIDUAL_TIERS = 6;
export const INDIVIDUAL_FROM_MAX = 9999;
export const INDIVIDUAL_PRICE_MAX = 1_000_000;
/** Вступление «О сервисе» и пункты «Что входит в «Премиум»» — потолки, при которых лист остаётся одним. */
export const ABOUT_MAX = 400;
/** Подзаголовок блока цен и комментарий к «согласовано» — потолки, при которых блок не разъезжается. */
export const PRICES_NOTE_MAX = 120;
export const AGREED_NOTE_MAX = 160;
export const INCLUDED_MAX_ITEMS = 7;
export const INCLUDED_ITEM_MAX = 160;

export type IndividualDraftError = "empty" | "count" | "first" | "order" | "price";

/** Что не так со строками цен; null — можно отправлять. */
export function individualDraftError(tiers: ReadonlyArray<{ from: number; priceRub: number }>): IndividualDraftError | null {
  if (tiers.length === 0) return "empty";
  if (tiers.length > MAX_INDIVIDUAL_TIERS) return "count";
  if (tiers[0].from !== 1) return "first";
  for (let i = 1; i < tiers.length; i += 1) {
    const from = tiers[i].from;
    if (!Number.isInteger(from) || from <= tiers[i - 1].from || from > INDIVIDUAL_FROM_MAX) return "order";
  }
  for (const tier of tiers) {
    if (!Number.isInteger(tier.priceRub) || tier.priceRub < 1 || tier.priceRub > INDIVIDUAL_PRICE_MAX) return "price";
  }
  return null;
}

function normalizeTiers(value: unknown): ProposalTier[] | null {
  if (!Array.isArray(value)) return null;
  const tiers = value.map((item) => {
    const row = (item ?? {}) as { from?: unknown; priceRub?: unknown };
    return { from: Number(row.from), priceRub: Number(row.priceRub) };
  });
  return individualDraftError(tiers) === null ? tiers : null;
}

/** Объектов у клиента — целое от 1 до 9 999. */
export function individualObjectsValid(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= INDIVIDUAL_FROM_MAX;
}

/** «До N объектов» у последней строки: целое не меньше её «от» и не больше 9 999. */
export function individualToValid(tiers: readonly ProposalTier[], value: unknown): value is number {
  const last = tiers[tiers.length - 1];
  return typeof value === "number" && Number.isInteger(value) && Boolean(last) && value >= last.from && value <= INDIVIDUAL_FROM_MAX;
}

/** Зачёркнутая цена из JSON; неверная или по умолчанию (прайс при 150) — undefined. */
export function normalizeCompare(value: unknown, defaultObjects: number): ProposalCompare | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { kind?: unknown; objects?: unknown; rub?: unknown };
  if (raw.kind === "none") return { kind: "none" };
  if (raw.kind === "custom" && typeof raw.rub === "number" && Number.isInteger(raw.rub) && raw.rub >= 1 && raw.rub <= INDIVIDUAL_PRICE_MAX) {
    return { kind: "custom", rub: raw.rub };
  }
  if (raw.kind === "price" && individualObjectsValid(raw.objects) && raw.objects !== defaultObjects) return { kind: "price", objects: raw.objects };
  return undefined;
}

function oneLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : null;
}

/** Прайс при скольких объектах зачёркнут по умолчанию (`SETUP_COMPARE_OBJECTS` в `sheets-setup.ts`). */
export const COMPARE_OBJECTS_DEFAULT = 150;

/** Подзаголовок блока индивидуальных цен по умолчанию (в окне его можно поменять или убрать). */
export const PRICES_NOTE_DEFAULT = "чем больше подключённых объектов — тем ниже стоимость для каждого";

/** Строки и период; объекты — только корректные (неверные отбрасываются, цены остаются). */
export function normalizeIndividual(value: unknown): ProposalIndividual | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const tiers = normalizeTiers(raw.tiers);
  if (!tiers) return null;
  const individual: ProposalIndividual = { cycle: raw.cycle === "year" ? "year" : "month", tiers };
  if (individualObjectsValid(raw.objects)) individual.objects = raw.objects;
  const compare = normalizeCompare(raw.compare, COMPARE_OBJECTS_DEFAULT);
  if (compare) individual.compare = compare;
  if (individualToValid(tiers, raw.to)) individual.to = raw.to;
  const note = oneLine(raw.note, PRICES_NOTE_MAX);
  if (note !== null) individual.note = note;
  if (raw.agreed === false) individual.agreed = false;
  const agreedNote = oneLine(raw.agreedNote, AGREED_NOTE_MAX);
  if (agreedNote) individual.agreedNote = agreedNote;
  if (raw.postpay === false) individual.postpay = false;
  return individual;
}

/** Строка цен для N объектов — последняя, чьё «от» не больше N (первая начинается с 1). */
export function individualTierFor(tiers: readonly ProposalTier[], count: number): ProposalTier {
  let found = tiers[0];
  for (const tier of tiers) if (tier.from <= count) found = tier;
  return found;
}

/** Цена одного объекта в месяц для сети из N объектов. */
export function individualPointPriceRub(tiers: readonly ProposalTier[], points: number): number {
  return individualTierFor(tiers, points).priceRub;
}

const NBSP = "\u00a0";

/**
 * «179 880 ₽» с неразрывными пробелами — так же, как `formatProposalRub`
 * (тест сверяет). Свой, потому что `./price` тянет словари цен всех языков
 * в окно ROOT, которое читает этот модуль.
 */
function rub(value: number): string {
  return `${new Intl.NumberFormat("ru-RU").format(Math.round(value)).replace(/\s/g, NBSP)}${NBSP}₽`;
}

/**
 * Сумма на всю сеть в месяц: по обычной цене прайса (`beforeRub`) и по
 * строке цен клиента (`afterRub`); объектов нет или число неверное — null.
 */
export function individualNetworkTotals(individual: ProposalIndividual, baseRub: number): { objects: number; beforeRub: number; afterRub: number } | null {
  const objects = individual.objects;
  if (!individualObjectsValid(objects)) return null;
  return { objects, beforeRub: baseRub * objects, afterRub: individualPointPriceRub(individual.tiers, objects) * objects };
}

/**
 * «Для 120 объектов: было 598 800 ₽ в месяц, стало 179 880 ₽, экономия 418 920 ₽.»;
 * цена не ниже обычной — «Для N объектов: X ₽ в месяц.»; без объектов — null.
 */
export function individualNetworkLine(individual: ProposalIndividual, baseRub: number): string | null {
  const totals = individualNetworkTotals(individual, baseRub);
  if (!totals) return null;
  const { objects, beforeRub: before, afterRub: after } = totals;
  const head = `Для ${objects} ${pluralRu(objects, "объекта", "объектов", "объектов")}`;
  if (!(after < before)) return `${head}: ${rub(after)} в месяц.`;
  return `${head}: было ${rub(before)} в месяц, стало ${rub(after)}, экономия ${rub(before - after)}.`;
}

/**
 * Индивидуальные цены последнего отправленного КП — по ним выставляют
 * «Счёт клиенту» (`Organization.individualPricesJson`).
 */
export type IndividualPrices = {
  plan: PaidTier;
  cycle: BillingCycle;
  tiers: ProposalTier[];
  objects: number | null;
  /** Когда отправлено КП, ISO. */
  sentAt: string;
  /** Кто отправил. */
  sentBy: string | null;
};

/** Сохранённые цены только в верном виде; иначе null (счёт по ним не выставить). */
export function normalizeIndividualPrices(raw: unknown): IndividualPrices | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!isPaidTier(value.plan)) return null;
  if (value.cycle !== "month" && value.cycle !== "year") return null;
  const tiers = normalizeTiers(value.tiers);
  if (!tiers) return null;
  if (typeof value.sentAt !== "string" || Number.isNaN(new Date(value.sentAt).getTime())) return null;
  return {
    plan: value.plan,
    cycle: value.cycle,
    tiers,
    objects: individualObjectsValid(value.objects) ? value.objects : null,
    sentAt: value.sentAt,
    sentBy: typeof value.sentBy === "string" ? value.sentBy : null,
  };
}

/** Сумма за период по сохранённым ценам: цена объекта × точки × (12 за год, 1 за месяц). */
export function individualPeriodRub(prices: Pick<IndividualPrices, "cycle" | "tiers">, points: number): number {
  return individualPointPriceRub(prices.tiers, points) * points * (prices.cycle === "year" ? 12 : 1);
}

/** «1–49», «150 и более»; одна строка цен — «1 и более»; с `last` — последняя «6–10». */
export function tierRangeLabel(tiers: readonly ProposalTier[], index: number, last?: number | null): string {
  const from = tiers[index].from;
  const next = tiers[index + 1];
  const to = next ? next.from - 1 : last && last >= from ? last : null;
  if (to === null) return `${from} и более`;
  return to === from ? String(from) : `${from}–${to}`;
}

/** Скидка от обычной цены в процентах, округлённая; null — цена не ниже обычной (или скидка меньше 0,5 %). */
export function tierDiscountPercent(priceRub: number, baseRub: number): number | null {
  if (!(baseRub > 0) || !(priceRub < baseRub)) return null;
  const percent = Math.round((1 - priceRub / baseRub) * 100);
  return percent > 0 ? percent : null;
}

/**
 * Вступление листа «О сервисе» (владелец: «контроль всех процессов
 * производства, ведения документации и исполнения задач и бэкофисом —
 * написать понятнее»). Не пищевым сферам — без производства и ХАССП.
 */
export function proposalAboutDefault(food: boolean): string {
  return food
    ? "В СЕТАП вы контролируете работу производства и офиса в одном месте: журналы ХАССП и СанПиН, документы и выполнение задач. Сотрудники отмечают сделанное с телефона, а руководитель видит, что и где не выполнено."
    : "В СЕТАП вы контролируете работу всех объектов и офиса в одном месте: журналы СанПиН, документы и выполнение задач. Сотрудники отмечают сделанное с телефона, а руководитель видит, что и где не выполнено.";
}

/** «Что входит в «Премиум»» — пункты владельца простыми словами (2026-12-04). */
export const PREMIUM_INCLUDED_DEFAULT: readonly string[] = [
  "Полностью электронная ППК по принципам ХАССП: рабочие инструкции, документированные процедуры, план лабораторных исследований и архив протоколов испытаний.",
  "Реестр договоров и актов выполненных работ.",
  "Контроль личных медицинских книжек сотрудников.",
  "Простой интерфейс, понятный рядовым сотрудникам.",
  "Работает при нестабильном интернете: записи сохраняются и уходят, когда появится связь.",
  "Встроенный ИИ российской разработки, сервис в реестре российского ПО, полная интеграция с MAX и работа при белых списках.",
];

/** Что не так со списком «Что входит»; null — можно отправлять. */
export function includedDraftError(items: readonly string[]): "count" | "length" | null {
  if (items.length > INCLUDED_MAX_ITEMS) return "count";
  if (items.some((item) => item.length > INCLUDED_ITEM_MAX)) return "length";
  return null;
}

/** Пункты без пустых строк и пробелов по краям; нет пунктов или сверх лимитов — null. */
export function normalizeIncluded(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
  const items = (value as string[]).map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (items.length === 0 || includedDraftError(items) !== null) return null;
  return items;
}
