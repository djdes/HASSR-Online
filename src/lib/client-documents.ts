/**
 * «Документы клиенту» в карточке клиента (панель платформы): договор, КП и
 * счёт — общие чистые правила для сервера и диалогов. Без базы.
 */

import { z } from "zod";

import { personName, postInSentence } from "@/lib/contracts/format";
import {
  ABOUT_MAX,
  INCLUDED_ITEM_MAX,
  INCLUDED_MAX_ITEMS,
  INDIVIDUAL_FROM_MAX,
  MAX_INDIVIDUAL_TIERS,
  PREMIUM_INCLUDED_DEFAULT,
  individualDraftError,
  normalizeIncluded,
  normalizeIndividual,
  type IndividualDraftError,
  type ProposalIndividual,
  type ProposalTier,
} from "@/lib/proposal/individual";
import type { ProposalPlan } from "@/lib/proposal/types";
import { validUntilError } from "@/lib/proposal/validity";
import { isTechnicalEmail } from "@/lib/technical-email";
import { addresseePostLine, formalGreeting, fullNameDative } from "@/lib/russian-names";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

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
 */
export function proposalRequestBody(draft: ProposalDraft) {
  const about = draft.about.replace(/\s+/g, " ").trim();
  const included = includedFromText(draft.includedText);
  const includedDefault = included.join("\n") === PREMIUM_INCLUDED_DEFAULT.join("\n");
  const objects = draft.individual.objects.trim();
  return {
    plan: draft.plan,
    addressee: draft.addressee,
    greeting: draft.greeting,
    extras: draft.extras,
    promoCode: draft.individual.on ? null : draft.promoCode || null,
    individual: draft.individual.on
      ? { cycle: draft.individual.cycle, tiers: tierDraftsToTiers(draft.individual.tiers), objects: objects === "" ? null : Number(objects) }
      : null,
    about: about && about !== draft.aboutDefault ? about : null,
    included: draft.plan === "premium" && included.length > 0 && !includedDefault ? included : null,
    validUntil: draft.validUntil.trim() || null,
  };
}

/** Что подставить в окно «КП для …» из последнего отправленного КП (аудит `client_proposal.send`). */
export type ProposalPrefill = {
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
 * переносится — иначе на телефоне письмо шире экрана.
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
  return message
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p style="margin:0 0 14px;color:#3c4053;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">${linkify(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
