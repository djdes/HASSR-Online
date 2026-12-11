/**
 * «Документы клиенту» в карточке клиента (панель платформы): договор, КП и
 * счёт — общие чистые правила для сервера и диалогов. Без базы.
 */

import { z } from "zod";

import { personName, postInSentence } from "@/lib/contracts/format";
import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import {
  ABOUT_MAX,
  AGREED_NOTE_MAX,
  COMPARE_OBJECTS_DEFAULT,
  DEFAULT_INDIVIDUAL_TIERS,
  INCLUDED_ITEM_MAX,
  INCLUDED_MAX_ITEMS,
  INDIVIDUAL_FROM_MAX,
  INDIVIDUAL_PRICE_MAX,
  MAX_INDIVIDUAL_TIERS,
  PREMIUM_INCLUDED_DEFAULT,
  PRICES_NOTE_DEFAULT,
  PRICES_NOTE_MAX,
  individualDraftError,
  individualNetworkLine,
  individualObjectsValid,
  individualPeriodRub,
  individualPointPriceRub,
  individualToValid,
  normalizeIncluded,
  normalizeIndividual,
  type IndividualDraftError,
  type IndividualPrices,
  type ProposalCompare,
  type ProposalIndividual,
  type ProposalTier,
} from "@/lib/proposal/individual";
import { PROPOSAL_LAYOUTS, isProposalLayout } from "@/lib/proposal/layouts";
import { parseEmphasis, stripEmphasis } from "@/lib/proposal/rich-text";
import type { ProposalLayout, ProposalPlan } from "@/lib/proposal/types";
import { proposalTrialLine } from "@/lib/proposal/summary";
import { isValidUntilDate, validUntilError } from "@/lib/proposal/validity";
import { PROPOSAL_PHONE_MAX } from "@/lib/proposal/vars";
import { isTechnicalEmail } from "@/lib/technical-email";
import { addresseePostLine, formalGreeting, fullNameDative } from "@/lib/russian-names";
import { MAX_POINTS, planPeriodPriceRub, planPointMonthlyRub, type BillingCycle, type PaidTier, type PlanRates } from "@/lib/tariff-plans";

/** Что не так со строками индивидуальных цен — простыми словами (окно ROOT проверяет то же до отправки). */
const INDIVIDUAL_ERRORS: Record<IndividualDraftError, string> = {
  empty: "Добавьте хотя бы одну строку цен",
  count: `Не больше ${MAX_INDIVIDUAL_TIERS} строк цен`,
  first: "Первая строка цен — с 1 объекта",
  order: "В каждой следующей строке объектов должно быть больше (до 9 999)",
  price: "Укажите цену за объект в каждой строке — от 1 до 1 000 000 ₽",
};

const OBJECTS_ERROR = "Объектов у клиента — целое число от 1 до 9 999";
const COMPARE_ERROR = "Зачёркнутая цена: объектов — от 1 до 9 999, своя цена — от 1 до 1 000 000 ₽";
const TO_ERROR = "«До скольких объектов» — не меньше, чем в последней строке цен, и не больше 9 999";

/** Индивидуальные цены по количеству объектов (2026-12-04); нет — цены прайса. */
const individualSchema = z
  .object({
    cycle: z.enum(["month", "year"]).default("month"),
    tiers: z
      .array(z.object({ from: z.number({ error: INDIVIDUAL_ERRORS.order }), priceRub: z.number({ error: INDIVIDUAL_ERRORS.price }) }))
      .max(MAX_INDIVIDUAL_TIERS, INDIVIDUAL_ERRORS.count),
    /** Объектов у клиента — для строки «Для N объектов: было …, стало …». */
    objects: z
      .number({ error: OBJECTS_ERROR })
      .int(OBJECTS_ERROR)
      .min(1, OBJECTS_ERROR)
      .max(INDIVIDUAL_FROM_MAX, OBJECTS_ERROR)
      .nullish()
      .transform((value) => value ?? null),
    // Вид блока цен КП СЕТАП (2026-12-11): зачёркнутая цена, «до N объектов», подзаголовок, плашка, пункт оплаты.
    compare: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("price"), objects: z.number().int().min(1, COMPARE_ERROR).max(INDIVIDUAL_FROM_MAX, COMPARE_ERROR) }),
        z.object({ kind: z.literal("custom"), rub: z.number().int().min(1, COMPARE_ERROR).max(INDIVIDUAL_PRICE_MAX, COMPARE_ERROR) }),
        z.object({ kind: z.literal("none") }),
      ])
      .nullish()
      .transform((value) => value ?? undefined),
    to: z.number().int().nullish().transform((value) => value ?? undefined),
    note: z.string().max(PRICES_NOTE_MAX, `Подзаголовок блока цен — не больше ${PRICES_NOTE_MAX} знаков`).nullish().transform((value) => value ?? undefined),
    agreed: z.boolean().default(true),
    agreedNote: z
      .string()
      .trim()
      .max(AGREED_NOTE_MAX, `Комментарий к «согласовано» — не больше ${AGREED_NOTE_MAX} знаков`)
      .nullish()
      .transform((value) => value || undefined),
    postpay: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    const error = individualDraftError(value.tiers);
    if (error) ctx.addIssue({ code: "custom", path: ["tiers"], message: INDIVIDUAL_ERRORS[error] });
    else if (value.to !== undefined && !individualToValid(value.tiers, value.to)) ctx.addIssue({ code: "custom", path: ["to"], message: TO_ERROR });
  })
  // Как хранится: без значений по умолчанию (плашка, оплата, прайс при 150) — см. `normalizeIndividual`.
  .transform((value): ProposalIndividual => ({ ...(normalizeIndividual(value) as ProposalIndividual), objects: value.objects }));

const VALID_UNTIL_ERRORS = {
  format: "Срок действия цен — дата в формате ГГГГ-ММ-ДД",
  past: "Срок действия цен не может быть раньше сегодняшнего дня",
  far: "Срок действия цен — не дальше чем через год",
} as const;

/** «Цены действуют до …»: пусто — без срока. */
const validUntilSchema = z
  .string()
  .trim()
  .nullish()
  .transform((value) => value || null)
  .superRefine((value, ctx) => {
    if (value === null) return;
    const error = validUntilError(value, new Date());
    if (error) ctx.addIssue({ code: "custom", message: VALID_UNTIL_ERRORS[error] });
  });

/** «Что входит в «Премиум»» — строки без пробелов по краям, пустые выброшены; ничего не осталось — null. */
const includedSchema = z
  .array(z.string())
  .transform((items) => items.map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean))
  .pipe(
    z
      .array(z.string().max(INCLUDED_ITEM_MAX, `Пункт списка «Что входит» — не больше ${INCLUDED_ITEM_MAX} знаков`))
      .max(INCLUDED_MAX_ITEMS, `В списке «Что входит» — не больше ${INCLUDED_MAX_ITEMS} пунктов`),
  );

const PHONE_ERROR = "Телефон в КП — номер, не меньше 6 цифр";

/** Телефон в КП: пусто — телефоны компании, как на сайте. */
const proposalPhoneSchema = z
  .string()
  .trim()
  .max(PROPOSAL_PHONE_MAX, PHONE_ERROR)
  .nullish()
  .transform((value) => value || null)
  .refine((value) => value === null || value.replace(/\D/g, "").length >= 6, PHONE_ERROR);

/** Поля КП из диалога карточки клиента (общие для PDF и отправки). */
export const clientProposalSchema = z.object({
  /** Вариант листа (2026-12-05): «Подробно», «Коротко», «Вопросы и ответы», «Письмо». */
  layout: z.enum(PROPOSAL_LAYOUTS).default("detailed"),
  plan: z.enum(["standard", "premium", "vip"]).default("standard"),
  addressee: z.string().trim().max(200).nullish().transform((value) => value || null),
  greeting: z.string().trim().max(120).nullish().transform((value) => value || null),
  extras: z.object({ ppk: z.boolean().default(true), equipment: z.boolean().default(true) }).default({ ppk: true, equipment: true }),
  promoCode: z.string().trim().max(64).nullish().transform((value) => value || null),
  individual: individualSchema.nullish().transform((value) => value ?? null),
  about: z
    .string()
    .trim()
    .max(ABOUT_MAX, `Вступление — не больше ${ABOUT_MAX} знаков`)
    .nullish()
    .transform((value) => value || null),
  included: includedSchema.nullish().transform((items) => (items && items.length > 0 ? items : null)),
  validUntil: validUntilSchema,
  /** Телефон в шапке, подвале и подписи (2026-12-10): партнёра или отдельный; null — как на сайте. */
  phone: proposalPhoneSchema,
  /** Пункт и бонус «заморозка» на лето в вариантах СЕТАП (2026-12-11). */
  freeze: z.boolean().default(true),
});

/**
 * Телефон в КП (2026-12-10): как на сайте, партнёра клиента (если клиент
 * привязан к партнёру, который не скрыт от клиента и указал телефон) или
 * отдельный номер — например, номер под конкретного клиента.
 */
export type ProposalPhoneMode = "site" | "partner" | "custom";
export type ProposalPartnerPhone = { brand: string; phone: string };

/** Что уйдёт в КП: null — телефоны компании (сайт). */
export function proposalPhoneValue(mode: ProposalPhoneMode, custom: string, partner: ProposalPartnerPhone | null): string | null {
  if (mode === "partner") return partner?.phone ?? null;
  if (mode === "custom") return custom.replace(/\s+/g, " ").trim() || null;
  return null;
}

/** «Другой номер» без цифр (меньше 6) — ошибка поля. */
export function proposalPhoneDraftError(mode: ProposalPhoneMode, custom: string): boolean {
  return mode === "custom" && custom.replace(/\D/g, "").length < 6;
}

/**
 * С чего начинается поле — всегда телефоны компании, как на сайте (владелец,
 * 2026-12-11): номер прошлого КП или партнёра больше не подставляется сам —
 * его выбирают в окне вручную.
 */
export const PROPOSAL_PHONE_START: { mode: ProposalPhoneMode; custom: string } = { mode: "site", custom: "" };

/** Промокод в КП: с индивидуальными ценами не применяется (и в аудите его нет). */
export function proposalPromoCode(input: { promoCode: string | null; individual: unknown }): string | null {
  return input.individual ? null : input.promoCode;
}

/** Строка цен в окне «КП для …»: поля ввода как есть (пустое — ещё не заполнено). */
export type ProposalTierDraft = { from: string; price: string };

/** Пустое поле — NaN: проверка строк (`individualDraftError`) не пропустит такой черновик. */
export function tierDraftsToTiers(drafts: readonly ProposalTierDraft[]): ProposalTier[] {
  const number = (value: string) => (value.trim() === "" ? Number.NaN : Number(value));
  return drafts.map((draft) => ({ from: number(draft.from), priceRub: number(draft.price) }));
}

/** «Что входит» из поля окна: строка — пункт, пустые строки выброшены. */
export function includedFromText(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Что набрано в окне «КП для …» — до запроса PDF или отправки. */
export type ProposalDraft = {
  layout: ProposalLayout;
  plan: ProposalPlan;
  addressee: string;
  greeting: string;
  extras: { ppk: boolean; equipment: boolean };
  promoCode: string;
  /** `objects` — «Объектов у клиента» как набрано (пусто — без строки на сеть); `look` — вид блока цен СЕТАП. */
  individual: { on: boolean; cycle: "month" | "year"; tiers: ProposalTierDraft[]; objects: string; look?: ProposalLookDraft };
  about: string;
  /** Вступление по сфере клиента: не правили — уходит null, сервер возьмёт его сам. */
  aboutDefault: string;
  includedText: string;
  /** «Цены действуют до» — `ГГГГ-ММ-ДД` из поля даты; пусто — без срока. */
  validUntil: string;
  /** Телефон в КП (`proposalPhoneValue`): null — как на сайте. */
  phone: string | null;
  /** «Заморозка» на лето в вариантах СЕТАП; нет — включена. */
  freeze?: boolean;
};

/**
 * Тело запроса PDF и отправки из окна: с индивидуальными ценами промокод не
 * уходит; тексты по умолчанию — null; «Что входит» — только у «Премиума».
 * Поля, которых нет в выбранном варианте листа, уходят null (2026-12-05):
 * у «Коротко» нет обращения, вступление и «Что входит» — только у «Подробно».
 */
export function proposalRequestBody(draft: ProposalDraft) {
  const detailed = draft.layout === "detailed";
  const about = draft.about.replace(/\s+/g, " ").trim();
  const included = includedFromText(draft.includedText);
  const includedDefault = included.join("\n") === PREMIUM_INCLUDED_DEFAULT.join("\n");
  const objects = draft.individual.objects.trim();
  return {
    layout: draft.layout,
    plan: draft.plan,
    addressee: draft.addressee,
    greeting: draft.layout === "short" ? null : draft.greeting,
    extras: draft.extras,
    promoCode: draft.individual.on ? null : draft.promoCode || null,
    individual: draft.individual.on
      ? {
          cycle: draft.individual.cycle,
          tiers: tierDraftsToTiers(draft.individual.tiers),
          objects: objects === "" ? null : Number(objects),
          ...(draft.individual.look ? proposalLookBody(draft.individual.look) : {}),
        }
      : null,
    about: detailed && about && about !== draft.aboutDefault ? about : null,
    included: detailed && draft.plan === "premium" && included.length > 0 && !includedDefault ? included : null,
    validUntil: draft.validUntil.trim() || null,
    phone: draft.phone,
    freeze: draft.freeze !== false,
  };
}

/**
 * Вид блока индивидуальных цен в КП СЕТАП как набрано в окне (2026-12-11, владелец:
 * «максимум возможностей по ценам»): зачёркнутая цена, «до N объектов» у последней
 * строки, подзаголовок, плашка «Индивидуально согласовано» с комментарием, пункт оплаты.
 */
export type ProposalLookDraft = {
  compare: ProposalCompare["kind"];
  compareObjects: string;
  compareRub: string;
  /** «До скольких объектов» последняя строка; пусто — «… и более». */
  to: string;
  note: string;
  agreed: boolean;
  agreedNote: string;
  postpay: boolean;
};

/** Начало полей вида: по прошлому КП или по умолчанию (прайс при 150, «и более», плашка и оплата включены). */
export function proposalLookStart(individual: ProposalIndividual | null): ProposalLookDraft {
  const compare = individual?.compare;
  return {
    compare: compare?.kind ?? "price",
    compareObjects: String(compare?.kind === "price" ? compare.objects : COMPARE_OBJECTS_DEFAULT),
    compareRub: compare?.kind === "custom" ? String(compare.rub) : "",
    to: individual?.to ? String(individual.to) : "",
    note: individual?.note ?? PRICES_NOTE_DEFAULT,
    agreed: individual?.agreed !== false,
    agreedNote: individual?.agreedNote ?? "",
    postpay: individual?.postpay !== false,
  };
}

export type ProposalLookError = "compare" | "to" | "note" | "agreedNote";

/** Что не так в полях вида; null — можно отправлять. Строки цен проверяет `individualDraftError`. */
export function proposalLookError(look: ProposalLookDraft, tiers: readonly ProposalTier[]): ProposalLookError | null {
  const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  if (look.compare === "price" && !individualObjectsValid(whole(look.compareObjects))) return "compare";
  if (look.compare === "custom") {
    const rub = whole(look.compareRub);
    if (!(rub >= 1 && rub <= INDIVIDUAL_PRICE_MAX)) return "compare";
  }
  if (look.to.trim() && individualDropsTo(tiers, whole(look.to))) return "to";
  if (look.note.replace(/\s+/g, " ").trim().length > PRICES_NOTE_MAX) return "note";
  if (look.agreedNote.replace(/\s+/g, " ").trim().length > AGREED_NOTE_MAX) return "agreedNote";
  return null;
}

function individualDropsTo(tiers: readonly ProposalTier[], to: number): boolean {
  return individualDraftError(tiers) === null && !individualToValid(tiers, to);
}

/** Зачёркнутая цена за объект для окна (скидка в строках цен); null — без зачёркнутой или поле не готово. */
export function proposalLookCompareRub(look: ProposalLookDraft, rates: PlanRates, plan: PaidTier): number | null {
  if (look.compare === "none") return null;
  if (look.compare === "custom") {
    const rub = Number(look.compareRub.trim());
    return /^\d+$/.test(look.compareRub.trim()) && rub >= 1 ? rub : null;
  }
  const objects = Number(look.compareObjects.trim());
  if (!/^\d+$/.test(look.compareObjects.trim()) || !individualObjectsValid(objects)) return null;
  // Как в листе: «Премиум» (у «VIP» — «VIP») за год со скидкой за количество.
  return planPointMonthlyRub(rates, plan === "vip" ? "vip" : "premium", "year", objects);
}

/** Поля вида → тело запроса: только отличное от умолчания (так их и хранит `normalizeIndividual`). */
function proposalLookBody(look: ProposalLookDraft) {
  const note = look.note.replace(/\s+/g, " ").trim();
  const agreedNote = look.agreedNote.replace(/\s+/g, " ").trim();
  const to = look.to.trim();
  const compare: ProposalCompare | null =
    look.compare === "none"
      ? { kind: "none" }
      : look.compare === "custom"
        ? { kind: "custom", rub: Number(look.compareRub.trim()) }
        : Number(look.compareObjects.trim()) === COMPARE_OBJECTS_DEFAULT
          ? null
          : { kind: "price", objects: Number(look.compareObjects.trim()) };
  return {
    ...(compare ? { compare } : {}),
    ...(to ? { to: Number(to) } : {}),
    ...(note !== PRICES_NOTE_DEFAULT ? { note } : {}),
    ...(look.agreed ? {} : { agreed: false }),
    ...(agreedNote ? { agreedNote } : {}),
    ...(look.postpay ? {} : { postpay: false }),
  };
}

/**
 * Что подставить в окно «КП для …» из последнего отправленного КП (аудит
 * `client_proposal.send`). С 2026-12-05 — и поля отправки: обращение, срок цен,
 * промокод, тема и текст, получатели (почта, Telegram, MAX) и вложение PDF.
 * В старых записях темы, текста, мессенджеров и `attachPdf` нет: null, пусто
 * и «с вложением» (раньше PDF прикладывался всегда).
 */
export type ProposalPrefill = {
  layout: ProposalLayout;
  plan: ProposalPlan;
  extras: { ppk: boolean; equipment: boolean };
  individual: ProposalIndividual | null;
  about: string | null;
  included: string[] | null;
  addressee: string | null;
  greeting: string | null;
  validUntil: string | null;
  /** Телефон в КП; `phoneKnown` — в записи он есть (раньше 2026-12-10 его не писали). */
  phone: string | null;
  phoneKnown: boolean;
  /** «Заморозка» в вариантах СЕТАП (2026-12-11); в старых записях её нет — включена. */
  freeze: boolean;
  promoCode: string | null;
  subject: string | null;
  message: string | null;
  to: string[];
  /** Сотрудники клиента (id), кому КП ушло в Telegram и в MAX. */
  telegram: string[];
  max: string[];
  attachPdf: boolean;
};

/** Сколько сотрудников клиента можно выбрать в Telegram и в MAX за одну отправку. */
export const PROPOSAL_MESSENGER_MAX = 20;

function auditText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= max ? text : null;
}

function auditUserIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64);
  return [...new Set(ids)].slice(0, PROPOSAL_MESSENGER_MAX);
}

function auditEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const emails = value.map((item) => (typeof item === "string" ? deliverableEmail(item) : null)).filter((email): email is string => Boolean(email));
  return [...new Set(emails)].slice(0, 10);
}

/** Детали аудита → заполнение окна; сломанные части — по умолчанию, не объект — null. */
export function proposalPrefillFromAudit(details: unknown): ProposalPrefill | null {
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  const raw = details as Record<string, unknown>;
  const extras = (raw.extras && typeof raw.extras === "object" ? raw.extras : {}) as { ppk?: unknown; equipment?: unknown };
  const about = typeof raw.about === "string" ? raw.about.replace(/\s+/g, " ").trim() : "";
  return {
    layout: isProposalLayout(raw.layout) ? raw.layout : "detailed",
    plan: raw.plan === "premium" || raw.plan === "vip" ? raw.plan : "standard",
    extras: { ppk: extras.ppk !== false, equipment: extras.equipment !== false },
    individual: normalizeIndividual(raw.individual),
    about: about && about.length <= ABOUT_MAX ? about : null,
    included: normalizeIncluded(raw.included),
    addressee: auditText(raw.addressee, 200),
    greeting: auditText(raw.greeting, 120),
    validUntil: isValidUntilDate(raw.validUntil) ? raw.validUntil : null,
    phone: auditText(raw.phone, PROPOSAL_PHONE_MAX),
    phoneKnown: Object.hasOwn(raw, "phone"),
    freeze: raw.freeze !== false,
    promoCode: auditText(raw.promoCode, 64),
    subject: auditText(raw.subject, 200),
    message: auditText(raw.message, 4000),
    to: auditEmails(raw.to),
    telegram: auditUserIds(raw.telegram),
    max: auditUserIds(raw.max),
    attachPdf: raw.attachPdf !== false,
  };
}

/**
 * Последняя удачная отправка КП (аудит) → заполнение окна с датой; нет
 * отправки — null. `mine` — её отправил тот, кто открыл окно (тему и текст
 * восстанавливаем только ему: чужое письмо подписано чужим именем).
 */
export function proposalLastSent(
  row: { createdAt: Date; details: unknown; userId?: string | null } | null,
  viewerId?: string | null,
): (ProposalPrefill & { sentAt: string; mine: boolean }) | null {
  if (!row) return null;
  const prefill = proposalPrefillFromAudit(row.details);
  if (!prefill) return null;
  return { ...prefill, sentAt: row.createdAt.toISOString(), mine: Boolean(row.userId && viewerId && row.userId === viewerId) };
}

/** С чего начинается отправка в окне «КП для …»: по прошлому КП или по умолчанию. */
export type ProposalSendStart = {
  addressee: string;
  greeting: string;
  validUntil: string;
  promoCode: string;
  /** null — тема по умолчанию. */
  subject: string | null;
  /** null — текст по умолчанию (`defaultProposalMessage`). */
  message: string | null;
  /** null — получатели по умолчанию (владелец и бухгалтер). */
  to: string[] | null;
  telegram: string[];
  max: string[];
  attachPdf: boolean;
};

/**
 * Поля отправки по прошлому КП (2026-12-05, «сохранение отправленного КП»):
 * срок цен — если ещё действует, промокод — если его ещё предлагают и в КП
 * нет индивидуальных цен, мессенджеры — у кого они ещё привязаны, тема и
 * текст — только своему отправителю. Не осталось ни одного получателя —
 * получатели по умолчанию. Текст по умолчанию того КП (вариант и галка PDF —
 * как тогда) — не «свой»: он снова следует за вариантом и вложением.
 */
export function proposalSendStart(
  last: (ProposalPrefill & { mine: boolean }) | null,
  defaults: {
    addressee: string | null;
    greeting: string;
    promoCodes: readonly string[];
    messengers: ReadonlyArray<{ userId: string; telegram: boolean; max: boolean }>;
    now: Date;
    /** Текст письма по умолчанию — как в окне (`defaultProposalMessage` с отправителем и компанией). */
    defaultMessage: (layout: ProposalLayout, attachPdf: boolean) => string;
  },
): ProposalSendStart {
  const linked = (channel: "telegram" | "max", ids: readonly string[]) =>
    ids.filter((id) => defaults.messengers.some((person) => person.userId === id && person[channel]));
  const telegram = last ? linked("telegram", last.telegram) : [];
  const max = last ? linked("max", last.max) : [];
  const anyChannel = Boolean(last && (last.to.length > 0 || telegram.length > 0 || max.length > 0));
  const validUntil = last?.validUntil && validUntilError(last.validUntil, defaults.now) === null ? last.validUntil : "";
  const promoCode = last?.promoCode && !last.individual && defaults.promoCodes.includes(last.promoCode) ? last.promoCode : "";
  const attachPdf = last?.attachPdf ?? true;
  const ownMessage = last?.mine ? last.message : null;
  const message = last && ownMessage !== null && ownMessage === defaults.defaultMessage(last.layout, attachPdf) ? null : ownMessage;
  return {
    addressee: last?.addressee ?? defaults.addressee ?? "",
    greeting: last?.greeting ?? defaults.greeting,
    validUntil,
    promoCode,
    subject: last?.mine ? last.subject : null,
    message,
    to: anyChannel && last ? last.to : null,
    telegram: anyChannel ? telegram : [],
    max: anyChannel ? max : [],
    attachPdf,
  };
}

export type DocumentRecipientSource = "owner" | "company" | "accountant" | "person";

export type DocumentRecipient = { email: string; label: string; source: DocumentRecipientSource };

type ContactsLike = {
  owner: { name: string; email: string | null } | null;
  company: { emails: string[]; accountantEmail: string | null };
  people: Array<{ id: string; name: string; email: string | null; isActive: boolean; archived: boolean; isRoot: boolean }>;
};

/**
 * Дата в окнах «Документы клиенту» (2026-12-05) — по Москве, как время в
 * истории КП: сервер рисует в UTC, браузер — в своём поясе, и метка около
 * полуночи расходилась на день (ошибка гидратации). Дата без времени
 * («2026-12-04») — тот же календарный день.
 */
export function clientDocumentsDateFormatter(locale: string): (value: string) => string {
  const format = new Intl.DateTimeFormat(locale === "uz" ? "uz-Latn" : locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });
  return (value) => format.format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

export function deliverableEmail(value: string | null | undefined): string | null {
  const email = (value ?? "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email) || isTechnicalEmail(email)) return null;
  return email;
}

/**
 * Кому можно отправить документ: владелец, почты компании (ЕГРЮЛ и
 * «Реквизиты»), бухгалтер, активные сотрудники с настоящей почтой. Служебные
 * адреса и дубли — прочь; порядок — от самого вероятного адресата.
 */
export function clientDocumentRecipients(contacts: ContactsLike | null): DocumentRecipient[] {
  if (!contacts) return [];
  const out: DocumentRecipient[] = [];
  const add = (raw: string | null | undefined, label: string, source: DocumentRecipientSource) => {
    const email = deliverableEmail(raw);
    if (email && !out.some((item) => item.email === email)) out.push({ email, label, source });
  };
  if (contacts.owner) add(contacts.owner.email, contacts.owner.name, "owner");
  add(contacts.company.accountantEmail, "бухгалтер", "accountant");
  for (const email of contacts.company.emails) add(email, "компания", "company");
  for (const person of contacts.people) {
    if (!person.isActive || person.archived || person.isRoot) continue;
    add(person.email, person.name, "person");
  }
  return out;
}

/** «Генеральному директору Куликовой Виктории Викторовне» по руководителю из ЕГРЮЛ/«Реквизитов». */
export function defaultAddressee(director: { name: string | null; post: string | null }): string | null {
  const name = director.name?.trim();
  if (!name) return null;
  // ЕГРЮЛ пишет капслоком: «ГЕНЕРАЛЬНЫЙ ДИРЕКТОР» → «Генеральному директору».
  const post = addresseePostLine(postInSentence(director.post) ?? "руководитель");
  return `${post} ${fullNameDative(personName(name) ?? name)}`;
}

export function defaultGreeting(directorName: string | null | undefined): string {
  return formalGreeting(personName(directorName));
}

export function defaultInvoiceSubject(number: string): string {
  return `Счёт № ${number} на оплату СЕТАП`;
}

/** Письмо со счётом по умолчанию — короткое, со ссылкой на вложение. */
export function defaultInvoiceMessage(params: { number: string; amount: string; companyName: string }): string {
  return [
    "Здравствуйте!",
    `Направляем счёт № ${params.number} на ${params.amount} для ${params.companyName} — он во вложении (PDF). В счёте есть QR-код: отсканируйте его в приложении банка, и реквизиты с суммой подставятся сами.`,
    "После оплаты доступ продлится автоматически, а закрывающие документы появятся в кабинете.",
  ].join("\n\n");
}

/** Что внутри КП каждого варианта — для письма по умолчанию. */
const PROPOSAL_CONTENTS: Record<ProposalLayout, string> = {
  detailed: "стоимость, что входит в тариф и как начать",
  short: "цена и главное о сервисе на одном листе",
  faq: "ответы на частые вопросы, цена и как начать",
  letter: "коротко о сервисе, цена и как начать",
  full: "что умеет СЕТАП, индивидуальные цены и условия",
  brief: "главное о СЕТАП и цены на одном листе",
  cold: "коротко о СЕТАП и цена",
  email: "главное о СЕТАП и цена — прямо в письме",
  full2: "что вы теряете без СЕТАП, индивидуальная цена и условия",
};

/**
 * Текст по умолчанию в окне КП — один на почту, Telegram и MAX (2026-12-05):
 * что внутри выбранного варианта, вложение или только ссылка, пробный период
 * жирным, подпись: имя отправителя и телефоны компании — номер 495 и
 * мобильный, как на сайте (владелец, 2026-12-10).
 */
export function defaultProposalMessage(params: {
  companyName: string | null;
  sender: { name: string; phone: string | null; email: string | null };
  layout: ProposalLayout;
  attachPdf: boolean;
}): string {
  const attached = params.attachPdf ? "оно во вложении (PDF) и по ссылке ниже" : "откройте его по ссылке ниже";
  return [
    "Здравствуйте!",
    `Направляем коммерческое предложение СЕТАП${params.companyName ? ` для ${params.companyName}` : ""} — ${attached}: ${PROPOSAL_CONTENTS[params.layout]}.`,
    `Первые **${proposalTrialLine()}**. Удобнее обсудить голосом — позвоните или напишите мне, созвонимся.`,
    `С уважением, ${params.sender.name}\n${COMPANY_PHONES_LINE}`,
  ].join("\n\n");
}

/** Ссылка в тексте письма: http(s) до пробела, без знака препинания в конце. */
const TEXT_URL = /https?:\/\/[^\s<>"«»]*[^\s<>"«».,;:!?)]/g;

/**
 * Строка-кнопка (2026-12-10, «Видеопрезентация и остальные письма смотрятся
 * плохо»): «Видеопрезентация: https://…» — подпись до 60 знаков без ссылок и
 * точек внутри, двоеточие, одна ссылка. В письме — кнопка с подписью вместо
 * длинного адреса; в текстовой части письма строка остаётся как набрана.
 */
const LINK_LINE = /^([^\n:]{2,60}?)\s*:\s*(https?:\/\/[^\s<>"«»]*[^\s<>"«».,;:!?)])\s*$/;

export function linkLine(line: string): { label: string; url: string } | null {
  const match = LINK_LINE.exec(line.trim());
  if (!match) return null;
  const label = stripEmphasis(match[1]).replace(/^[•\-–—]\s*/, "").trim();
  if (!label || /https?:\/\//.test(label) || /[.!?]\s/.test(label)) return null;
  return { label, url: match[2] };
}

/** Адрес для показа: без «https://», длинный путь — с «…» (ссылка остаётся полной). */
export function displayUrl(url: string): string {
  const bare = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (bare.length <= 44) return bare;
  const slash = bare.indexOf("/");
  const host = slash === -1 ? bare : bare.slice(0, slash);
  return `${host}/…${bare.slice(-Math.max(8, 40 - host.length))}`;
}

const BUTTON_PRIMARY = "display:inline-block;background:#5566f6;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:600;font-size:15px;line-height:1.3";
const BUTTON_SECONDARY = "display:inline-block;background:#eef1ff;color:#3848c7;text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:600;font-size:15px;line-height:1.3";

/**
 * Текст письма → абзацы HTML. Ссылки из текста кликабельны и короче (без
 * «https://»), строки «Подпись: ссылка» — кнопками (первая в письме — синяя,
 * остальные — светлые), длинный адрес переносится — иначе на телефоне письмо
 * шире экрана. «**слова**» — жирным (2026-12-05, `rich-text.ts`): ссылка внутри
 * жирного тоже кликабельна.
 */
export function messageHtml(message: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const linkify = (text: string) => {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(TEXT_URL)) {
      const url = match[0];
      out += escape(text.slice(last, match.index)) + `<a href="${escape(url)}" style="color:#3848c7;text-decoration:underline">${escape(displayUrl(url))}</a>`;
      last = (match.index ?? 0) + url.length;
    }
    return out + escape(text.slice(last));
  };
  const rich = (text: string) =>
    parseEmphasis(text)
      .map((part) => (part.strong ? `<strong style="color:#0b1024;font-weight:700">${linkify(part.text)}</strong>` : linkify(part.text)))
      .join("");
  const P = '<p style="margin:0 0 14px;color:#3c4053;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">';
  let buttons = 0;
  const button = (link: { label: string; url: string }) =>
    `<a href="${escape(link.url)}" data-email-button style="${buttons++ === 0 ? BUTTON_PRIMARY : BUTTON_SECONDARY}">${escape(link.label)}</a>`;
  return message
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      // Строки абзаца: подряд идущие «Подпись: ссылка» — группой кнопок, остальное — текстом.
      const out: string[] = [];
      let text: string[] = [];
      let group: string[] = [];
      const flushText = () => {
        if (text.length) out.push(`${P}${text.map(rich).join("<br>")}</p>`);
        text = [];
      };
      const flushGroup = () => {
        if (group.length) out.push(`<div data-email-buttons style="margin:4px 0 16px">${group.map((item) => `<div style="margin:0 0 10px">${item}</div>`).join("")}</div>`);
        group = [];
      };
      for (const line of paragraph.split("\n")) {
        const link = linkLine(line);
        if (link) {
          flushText();
          group.push(button(link));
        } else {
          flushGroup();
          text.push(line);
        }
      }
      flushText();
      flushGroup();
      return out.join("");
    })
    .join("");
}

/** Строки цен владельца (2026-12-04) и его пункты «Что входит в «Премиум»» — стартовые в окне КП. */
export const DEFAULT_PROPOSAL_TIER_DRAFTS: ProposalTierDraft[] = DEFAULT_INDIVIDUAL_TIERS.map((tier) => ({ from: String(tier.from), price: String(tier.priceRub) }));
export const DEFAULT_INCLUDED_TEXT = PREMIUM_INCLUDED_DEFAULT.join("\n");

/** Поля окна КП, которые заполняются по прошлому КП и сбрасываются «Начать заново». */
export type ProposalDialogFields = {
  layout: ProposalLayout;
  plan: PaidTier;
  extras: { ppk: boolean; equipment: boolean };
  individualOn: boolean;
  cycle: BillingCycle;
  tiers: ProposalTierDraft[];
  objects: string;
  look: ProposalLookDraft;
  /** «Заморозка» на лето (варианты СЕТАП). */
  freeze: boolean;
  about: string;
  includedText: string;
};

/** Поля окна: по прошлому КП (`last`) или по умолчанию (`null` — и для «Начать заново»). */
export function proposalDialogFields(last: ProposalPrefill | null, defaults: { about: string }): ProposalDialogFields {
  const individual = last?.individual ?? null;
  return {
    layout: last?.layout ?? "detailed",
    plan: last?.plan ?? "standard",
    extras: last ? { ...last.extras } : { ppk: true, equipment: true },
    individualOn: individual !== null,
    cycle: individual?.cycle ?? "month",
    tiers: (individual ? individual.tiers.map((tier) => ({ from: String(tier.from), price: String(tier.priceRub) })) : DEFAULT_PROPOSAL_TIER_DRAFTS).map((tier) => ({ ...tier })),
    // Объектов у клиента — только из прошлого КП. По умолчанию пусто: клиент растёт, и цены показываются
    // наперёд всей шкалой, без «Ваши N объектов» (владелец, 2026-12-10).
    objects: individual?.objects ? String(individual.objects) : "",
    look: proposalLookStart(individual),
    freeze: last?.freeze !== false,
    about: last?.about ?? defaults.about,
    includedText: last?.included?.length ? last.included.join("\n") : DEFAULT_INCLUDED_TEXT,
  };
}

/** «Объектов у клиента» как набрано: пусто — можно (строки на сеть не будет), иначе целое 1…9 999. */
export function objectsDraftError(draft: string): boolean {
  const value = draft.trim();
  if (value === "") return false;
  return !/^\d+$/.test(value) || !individualObjectsValid(Number(value));
}

/** Строка «Для N объектов: …» для окна — та же, что попадёт в КП; null — строки или число объектов не готовы. */
export function proposalNetworkPreview(draft: { cycle: BillingCycle; tiers: readonly ProposalTierDraft[]; objects: string }, baseRub: number): string | null {
  const objects = draft.objects.trim();
  if (objects === "" || objectsDraftError(objects)) return null;
  const tiers = tierDraftsToTiers(draft.tiers);
  if (individualDraftError(tiers) !== null) return null;
  return individualNetworkLine({ cycle: draft.cycle, tiers, objects: Number(objects) }, baseRub);
}

/**
 * Окно «Счёт клиенту»: тариф и период — как сегодня (подписка или «Стандарт» за год);
 * есть цены КП — переключатель включён, точек — «Объектов у клиента» из КП (не больше
 * лимита), иначе точки подписки, иначе 1.
 */
export function invoiceDialogDefaults(invoice: {
  current: { tier: PaidTier; cycle: BillingCycle; points: number } | null;
  individual: Pick<IndividualPrices, "objects"> | null;
}): { tier: PaidTier; cycle: BillingCycle; points: number; useIndividual: boolean } {
  return {
    tier: invoice.current?.tier ?? "standard",
    cycle: invoice.current?.cycle ?? "year",
    points: invoiceDefaultPoints(invoice, invoice.individual !== null),
    useIndividual: invoice.individual !== null,
  };
}

/**
 * Точки в окне счёта при включённых ценах КП — объекты из КП; выключили —
 * как сегодня: точки текущей подписки, иначе 1.
 */
export function invoiceDefaultPoints(
  invoice: { current: { points: number } | null; individual: Pick<IndividualPrices, "objects"> | null },
  useIndividual: boolean,
): number {
  const points = (useIndividual ? invoice.individual?.objects : null) ?? invoice.current?.points ?? 1;
  return Math.max(1, Math.min(MAX_POINTS, Math.floor(points)));
}

/**
 * Что уходит в `POST …/invoices` и ориентир суммы. По ценам КП — тариф и период
 * из КП, без промокода (цены сервер берёт сам, из браузера — только флаг);
 * иначе — как выбрано в окне, по прайсу.
 */
export function invoiceDraft(input: {
  stored: Pick<IndividualPrices, "plan" | "cycle" | "tiers"> | null;
  useIndividual: boolean;
  tier: PaidTier;
  cycle: BillingCycle;
  points: number;
  promoCode: string;
  rates: PlanRates;
}): { body: { tier: PaidTier; cycle: BillingCycle; points: number; promoCode: string | null; individual: boolean }; estimateRub: number; pointPriceRub: number | null } {
  const stored = input.useIndividual ? input.stored : null;
  if (stored) {
    return {
      body: { tier: stored.plan, cycle: stored.cycle, points: input.points, promoCode: null, individual: true },
      estimateRub: individualPeriodRub(stored, input.points),
      pointPriceRub: individualPointPriceRub(stored.tiers, input.points),
    };
  }
  return {
    body: { tier: input.tier, cycle: input.cycle, points: input.points, promoCode: input.promoCode || null, individual: false },
    estimateRub: planPeriodPriceRub(input.rates, input.tier, input.cycle, input.points),
    pointPriceRub: null,
  };
}
