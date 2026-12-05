/**
 * «Документы клиенту» в карточке клиента (панель платформы): договор, КП и
 * счёт — общие чистые правила для сервера и диалогов. Без базы.
 */

import { z } from "zod";

import { personName, postInSentence } from "@/lib/contracts/format";
import {
  ABOUT_MAX,
  DEFAULT_INDIVIDUAL_TIERS,
  INCLUDED_ITEM_MAX,
  INCLUDED_MAX_ITEMS,
  INDIVIDUAL_FROM_MAX,
  MAX_INDIVIDUAL_TIERS,
  PREMIUM_INCLUDED_DEFAULT,
  individualDraftError,
  individualNetworkLine,
  individualObjectsValid,
  individualPeriodRub,
  individualPointPriceRub,
  normalizeIncluded,
  normalizeIndividual,
  type IndividualDraftError,
  type IndividualPrices,
  type ProposalIndividual,
  type ProposalTier,
} from "@/lib/proposal/individual";
import { PROPOSAL_LAYOUTS, isProposalLayout } from "@/lib/proposal/layouts";
import { parseEmphasis } from "@/lib/proposal/rich-text";
import type { ProposalLayout, ProposalPlan } from "@/lib/proposal/types";
import { validUntilError } from "@/lib/proposal/validity";
import { isTechnicalEmail } from "@/lib/technical-email";
import { addresseePostLine, formalGreeting, fullNameDative } from "@/lib/russian-names";
import { MAX_POINTS, TRIAL_DAYS, planPeriodPriceRub, type BillingCycle, type PaidTier, type PlanRates } from "@/lib/tariff-plans";

/** Что не так со строками индивидуальных цен — простыми словами (окно ROOT проверяет то же до отправки). */
const INDIVIDUAL_ERRORS: Record<IndividualDraftError, string> = {
  empty: "Добавьте хотя бы одну строку цен",
  count: `Не больше ${MAX_INDIVIDUAL_TIERS} строк цен`,
  first: "Первая строка цен — с 1 объекта",
  order: "В каждой следующей строке объектов должно быть больше (до 9 999)",
  price: "Укажите цену за объект в каждой строке — от 1 до 1 000 000 ₽",
};

const OBJECTS_ERROR = "Объектов у клиента — целое число от 1 до 9 999";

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
  })
  .superRefine((value, ctx) => {
    const error = individualDraftError(value.tiers);
    if (error) ctx.addIssue({ code: "custom", path: ["tiers"], message: INDIVIDUAL_ERRORS[error] });
  });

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
});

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
  /** `objects` — «Объектов у клиента» как набрано (пусто — без строки на сеть). */
  individual: { on: boolean; cycle: "month" | "year"; tiers: ProposalTierDraft[]; objects: string };
  about: string;
  /** Вступление по сфере клиента: не правили — уходит null, сервер возьмёт его сам. */
  aboutDefault: string;
  includedText: string;
  /** «Цены действуют до» — `ГГГГ-ММ-ДД` из поля даты; пусто — без срока. */
  validUntil: string;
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
      ? { cycle: draft.individual.cycle, tiers: tierDraftsToTiers(draft.individual.tiers), objects: objects === "" ? null : Number(objects) }
      : null,
    about: detailed && about && about !== draft.aboutDefault ? about : null,
    included: detailed && draft.plan === "premium" && included.length > 0 && !includedDefault ? included : null,
    validUntil: draft.validUntil.trim() || null,
  };
}

/** Что подставить в окно «КП для …» из последнего отправленного КП (аудит `client_proposal.send`). */
export type ProposalPrefill = {
  layout: ProposalLayout;
  plan: ProposalPlan;
  extras: { ppk: boolean; equipment: boolean };
  individual: ProposalIndividual | null;
  about: string | null;
  included: string[] | null;
};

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
  };
}

/** Последняя удачная отправка КП (аудит) → заполнение окна с датой; нет отправки — null. */
export function proposalLastSent(row: { createdAt: Date; details: unknown } | null): (ProposalPrefill & { sentAt: string }) | null {
  if (!row) return null;
  const prefill = proposalPrefillFromAudit(row.details);
  return prefill ? { ...prefill, sentAt: row.createdAt.toISOString() } : null;
}

export type DocumentRecipientSource = "owner" | "company" | "accountant" | "person";

export type DocumentRecipient = { email: string; label: string; source: DocumentRecipientSource };

type ContactsLike = {
  owner: { name: string; email: string | null } | null;
  company: { emails: string[]; accountantEmail: string | null };
  people: Array<{ id: string; name: string; email: string | null; isActive: boolean; archived: boolean; isRoot: boolean }>;
};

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
  return `Счёт № ${number} на оплату WeSetup`;
}

/** Письмо со счётом по умолчанию — короткое, со ссылкой на вложение. */
export function defaultInvoiceMessage(params: { number: string; amount: string; companyName: string }): string {
  return [
    "Здравствуйте!",
    `Направляем счёт № ${params.number} на ${params.amount} для ${params.companyName} — он во вложении (PDF). В счёте есть QR-код: отсканируйте его в приложении банка, и реквизиты с суммой подставятся сами.`,
    "После оплаты доступ продлится автоматически, а закрывающие документы появятся в кабинете.",
  ].join("\n\n");
}

export function defaultProposalMessage(params: { companyName: string | null; senderName: string }): string {
  return [
    "Здравствуйте!",
    `Направляем коммерческое предложение WeSetup${params.companyName ? ` для ${params.companyName}` : ""} — оно во вложении (PDF): стоимость, что входит в тариф и как начать.`,
    `Первые ${TRIAL_DAYS} дней — бесплатно и без карты. Если удобнее обсудить голосом — ответьте на это письмо, созвонимся.`,
    `С уважением, ${params.senderName}`,
  ].join("\n\n");
}

/** Ссылка в тексте письма: http(s) до пробела, без знака препинания в конце. */
const TEXT_URL = /https?:\/\/[^\s<>"«»]*[^\s<>"«».,;:!?)]/g;

/**
 * Текст письма → абзацы HTML. Ссылки из текста кликабельны (шаблоны «Писем
 * клиенту» состоят из ссылок на презентацию, PDF, тарифы), а длинный адрес
 * переносится — иначе на телефоне письмо шире экрана. «**слова**» — жирным
 * (2026-12-05, `rich-text.ts`): ссылка внутри жирного тоже кликабельна.
 */
export function messageHtml(message: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const linkify = (text: string) => {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(TEXT_URL)) {
      const url = match[0];
      out += escape(text.slice(last, match.index)) + `<a href="${escape(url)}" style="color:#3848c7;text-decoration:underline">${escape(url)}</a>`;
      last = (match.index ?? 0) + url.length;
    }
    return out + escape(text.slice(last));
  };
  const rich = (paragraph: string) =>
    parseEmphasis(paragraph)
      .map((part) => (part.strong ? `<strong style="color:#0b1024;font-weight:700">${linkify(part.text)}</strong>` : linkify(part.text)))
      .join("");
  return message
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p style="margin:0 0 14px;color:#3c4053;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">${rich(paragraph).replace(/\n/g, "<br>")}</p>`)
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
    objects: individual?.objects ? String(individual.objects) : "",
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
