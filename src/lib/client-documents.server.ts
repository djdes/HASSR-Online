import { Prisma } from "@prisma/client";
import { signaturePosition } from "@/lib/platform-roles";
import type { Session } from "next-auth";

import { readPlatformRequisites } from "@/lib/closing-documents/requisites";
import { db } from "@/lib/db";
import { loadDocumentOrgBlock } from "@/lib/document-org-block.server";
import { renderEmailLayout } from "@/lib/email";
import { invoiceFilename, invoiceRequisitesReady } from "@/lib/invoices/build";
import { createInvoiceOrder, createServiceInvoiceOrder, renderInvoice } from "@/lib/invoices/service";
import type { ServiceLine } from "@/lib/invoices/service-line";
import { canUsePlatformSection } from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { sendStaffEmail, type StaffEmailResult } from "@/lib/platform-mail.server";
import { renderProposalPdfAndSummary, renderSetupEmailForVars } from "@/lib/proposal";
import { clientProposalEmail } from "@/lib/proposal/client-email";
import { infoRequestFileName, renderInfoRequestXlsx } from "@/lib/proposal/info-request-xlsx";
import {
  individualPointPriceRub,
  normalizeIndividualPrices,
  proposalAboutDefault,
  type IndividualPrices,
  type ProposalIndividual,
} from "@/lib/proposal/individual";
import { proposalFileName, proposalLinkUrl } from "@/lib/proposal/link";
import {
  createProposalLink,
  deleteProposalLink,
  lastProposalLink,
  listProposalHistory,
  setProposalLinkChannels,
  type ProposalHistoryItem,
  type ProposalLinkChannels,
} from "@/lib/proposal/link.server";
import { messengerBots, sendProposalMax, sendProposalTelegram, type MessengerOutcome } from "@/lib/proposal/messengers.server";
import { listProposalPromoOptions, resolveProposalForm, type ProposalPromoOption } from "@/lib/proposal/root.server";
import { isProposalSphere, proposalSphereCopy } from "@/lib/proposal/spheres";
import type { ProposalLayout, ProposalPlan, ProposalSender, ProposalVars } from "@/lib/proposal/types";
import { getVisibleOrgBranding } from "@/lib/partners/branding";
import { loadClientContacts } from "@/lib/root-client-card.server";
import { loadPackageCandidates, type PackageCandidates } from "@/lib/client-documents-package.server";
import { isTechnicalEmail } from "@/lib/technical-email";
import { isBillingCycle, isPaidTier, normalizePoints, type BillingCycle, type PaidTier, type PlanRates } from "@/lib/tariff-plans";
import { readPlanPricing } from "@/lib/tariffs";

import {
  clientDocumentRecipients,
  defaultAddressee,
  defaultGreeting,
  defaultInvoiceMessage,
  defaultInvoiceSubject,
  messageHtml,
  proposalLastSent,
  proposalPromoCode,
  type DocumentRecipient,
  type ProposalPartnerPhone,
  type ProposalPrefill,
} from "./client-documents";

/**
 * «Документы клиенту» в карточке клиента: КП и счёт «от пользователя» —
 * письмо уходит с личной почты сотрудника панели (`sendStaffEmail`), КП
 * подписан им же. Договор — `src/lib/contracts`.
 */

export const CLIENT_PROPOSAL_AUDIT = "client_proposal.send";
/** Ссылку на КП отключили в окне «КП для …». */
export const CLIENT_PROPOSAL_REVOKE_AUDIT = "client_proposal.revoke";
export const CLIENT_INVOICE_AUDIT = "client_invoice.send";

export type StaffSender = Required<Pick<ProposalSender, "name">> & {
  position: string | null;
  phone: string | null;
  email: string | null;
  /** Есть проверенная личная почта — письмо уйдёт с неё. */
  personalMailbox: boolean;
};

/** Подпись КП и писем: настройки «Моей почты» сотрудника, его должность и роль в панели, иначе профиль. */
export async function staffSender(userId: string): Promise<StaffSender> {
  const [mailbox, user] = await Promise.all([
    db.platformMailSender.findUnique({ where: { userId } }),
    db.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        email: true,
        contactEmail: true,
        phone: true,
        positionTitle: true,
        platformTitle: true,
        platformRole: { select: { title: true, signatureTitle: true } },
      },
    }),
  ]);
  const login = user?.email && !isTechnicalEmail(user.email) ? user.email : null;
  return {
    name: mailbox?.fromName?.trim() || user?.name || "Команда СЕТАП",
    // Личная должность (задал владелец) → «Моя почта» → роль → должность в кабинете.
    position: signaturePosition({
      platformTitle: user?.platformTitle,
      mailboxPosition: mailbox?.position,
      role: user?.platformRole ?? null,
      positionTitle: user?.positionTitle,
    }),
    phone: mailbox?.phone?.trim() || user?.phone?.trim() || null,
    email: mailbox?.fromEmail?.trim() || user?.contactEmail?.trim() || login,
    personalMailbox: Boolean(mailbox?.enabled && mailbox.verifiedAt),
  };
}

export type ClientDocumentsContext = {
  organizationId: string;
  companyName: string;
  permissions: { sales: boolean; billing: boolean };
  recipients: DocumentRecipient[];
  proposal: {
    addressee: string | null;
    greeting: string;
    /** Вступление «О сервисе» по сфере клиента — текст по умолчанию в окне. */
    about: string;
    promoOptions: ProposalPromoOption[];
    /** Партнёр клиента с телефоном (не скрыт от клиента) — вариант «Телефон в КП»; null — нет. */
    partnerPhone: ProposalPartnerPhone | null;
    sender: StaffSender;
    subject: string;
    lastSentAt: string | null;
    lastSentBy: string | null;
    /**
     * Последнее отправленное КП — чем заполнить окно («Заполнено по КП от …»);
     * `mine` — его отправил тот, кто открыл окно (тогда восстанавливаются тема и текст).
     */
    last: (ProposalPrefill & { sentAt: string; mine: boolean }) | null;
    /** Веб-версия последнего КП: сколько раз клиент открыл ссылку. */
    link: { sentAt: string; openCount: number; lastOpenedAt: string | null } | null;
    /** Сотрудники клиента, привязавшие Telegram или MAX (владелец — первым): кому можно отправить КП ботом. */
    messengers: ProposalMessenger[];
    /** Настроены ли боты Telegram и MAX. */
    bots: { telegram: boolean; max: boolean };
    /** «Отправленные КП» — последние ссылки, новые сверху. */
    history: ProposalHistoryItem[];
  };
  invoice: {
    blockers: string[];
    rates: PlanRates;
    current: { tier: PaidTier; cycle: BillingCycle; points: number } | null;
    /** Индивидуальные цены последнего КП — счёт по ним; null — не сохранены. */
    individual: IndividualPrices | null;
    latest: { id: number; amountRub: number; status: string; createdAt: string; tariffKey: string } | null;
    /** Баланс клиента — галочка «Списать с баланса» в окне счёта (заказы, 11.12.2026). */
    balanceRub?: number;
  };
  contract: { number: string; status: string; date: string } | null;
  /** Что можно отправить пакетом: действующий договор и неотменённый счёт. */
  package: PackageCandidates;
};

export type ProposalMessenger = { userId: string; name: string; position: string | null; isOwner: boolean; telegram: boolean; max: boolean };

type MessengerPeople = Array<{
  id: string;
  name: string;
  position: string | null;
  isOwner: boolean;
  telegram: boolean;
  max: boolean;
  isActive: boolean;
  archived: boolean;
  isRoot: boolean;
}>;

/** Кому из сотрудников клиента можно отправить КП в мессенджер: активные, с привязкой; владелец первым. */
function proposalMessengers(people: MessengerPeople | null | undefined): ProposalMessenger[] {
  return (people ?? [])
    .filter((person) => person.isActive && !person.archived && !person.isRoot && (person.telegram || person.max))
    .map((person) => ({ userId: person.id, name: person.name, position: person.position, isOwner: person.isOwner, telegram: person.telegram, max: person.max }))
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
}

/** Строки истории до 2026-12-05 без каналов: адреса почты — из записи аудита с той же ссылкой. */
function historyWithAuditEmails(history: ProposalHistoryItem[], audits: Array<{ details: unknown }>): ProposalHistoryItem[] {
  const emailsByLink = new Map<string, string[]>();
  for (const row of audits) {
    const details = row.details && typeof row.details === "object" && !Array.isArray(row.details) ? (row.details as Record<string, unknown>) : null;
    if (!details || typeof details.linkId !== "string" || emailsByLink.has(details.linkId)) continue;
    emailsByLink.set(details.linkId, Array.isArray(details.to) ? details.to.filter((email): email is string => typeof email === "string") : []);
  }
  return history.map((item) => {
    if (item.channels) return item;
    const email = emailsByLink.get(item.id);
    return email ? { ...item, channels: { email, telegram: [], max: [], link: false } } : item;
  });
}

export async function loadClientDocumentsContext(organizationId: string, session: Session): Promise<ClientDocumentsContext | null> {
  const [org, block, contacts, viewer, requisites, pricing, latestInvoice, latestContract, lastProposal, promoOptions, sender, packageCandidates, link, history, sendAudits, partnerBrand] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        name: true,
        type: true,
        individualPricesJson: true,
        balanceRub: true,
        account: { select: { subscriptionPlan: true, planCycle: true, planPoints: true } },
      },
    }),
    loadDocumentOrgBlock(organizationId),
    loadClientContacts(organizationId),
    platformViewerForSession(session),
    readPlatformRequisites(),
    readPlanPricing(),
    db.paymentOrder.findFirst({
      where: { organizationId, paymentMethod: "invoice" },
      orderBy: { createdAt: "desc" },
      select: { id: true, amountRub: true, status: true, createdAt: true, tariffKey: true },
    }),
    db.clientContract.findFirst({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { number: true, status: true, issuedAt: true } }),
    db.auditLog.findFirst({
      where: { organizationId, action: CLIENT_PROPOSAL_AUDIT },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, userName: true, userId: true, details: true },
    }),
    listProposalPromoOptions().catch(() => []),
    staffSender(session.user.id),
    loadPackageCandidates(organizationId),
    lastProposalLink(organizationId),
    listProposalHistory(organizationId),
    db.auditLog.findMany({
      where: { organizationId, action: CLIENT_PROPOSAL_AUDIT },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { details: true },
    }),
    getVisibleOrgBranding(organizationId),
  ]);
  if (!org || !block) return null;
  const companyName = block.org.shortName;
  const blockers: string[] = [];
  if (!invoiceRequisitesReady(requisites)) blockers.push("requisites");
  if (!block.org.inn) blockers.push("inn");
  const account = org.account;
  const current =
    account && isPaidTier(account.subscriptionPlan)
      ? { tier: account.subscriptionPlan, cycle: isBillingCycle(account.planCycle) ? account.planCycle : ("month" as BillingCycle), points: normalizePoints(account.planPoints) }
      : null;
  return {
    organizationId,
    companyName,
    permissions: { sales: canUsePlatformSection(viewer, "sales"), billing: canUsePlatformSection(viewer, "billing") },
    recipients: clientDocumentRecipients(contacts),
    proposal: {
      addressee: defaultAddressee({ name: block.org.directorName, post: block.org.directorPost }),
      greeting: defaultGreeting(block.org.directorName),
      about: proposalAboutDefault(proposalSphereCopy(isProposalSphere(org.type) ? org.type : "other").food),
      promoOptions,
      partnerPhone: partnerBrand?.supportPhone?.trim() ? { brand: partnerBrand.brandName, phone: partnerBrand.supportPhone.trim() } : null,
      sender,
      subject: `Коммерческое предложение СЕТАП для ${companyName}`,
      lastSentAt: lastProposal?.createdAt.toISOString() ?? null,
      lastSentBy: lastProposal?.userName ?? null,
      last: proposalLastSent(lastProposal ?? null, session.user.id),
      link,
      messengers: proposalMessengers(contacts?.people),
      bots: messengerBots(),
      history: historyWithAuditEmails(history, sendAudits),
    },
    invoice: {
      blockers,
      rates: pricing.rates,
      current,
      individual: normalizeIndividualPrices(org.individualPricesJson),
      balanceRub: org.balanceRub,
      latest: latestInvoice
        ? { id: latestInvoice.id, amountRub: Number(latestInvoice.amountRub), status: latestInvoice.status, createdAt: latestInvoice.createdAt.toISOString(), tariffKey: latestInvoice.tariffKey }
        : null,
    },
    contract: latestContract ? { number: latestContract.number, status: latestContract.status, date: latestContract.issuedAt.toISOString().slice(0, 10) } : null,
    package: packageCandidates,
  };
}

// ───────────────────────────── КП ─────────────────────────────

export type ClientProposalInput = {
  /** Вариант листа из окна; нет — «Подробно». */
  layout?: ProposalLayout;
  plan: ProposalPlan;
  addressee: string | null;
  greeting: string | null;
  extras: { ppk: boolean; equipment: boolean };
  promoCode: string | null;
  /** Индивидуальные цены по количеству объектов; промокод с ними не применяется. */
  individual: ProposalIndividual | null;
  about: string | null;
  included: string[] | null;
  /** «Цены действуют до …» — `ГГГГ-ММ-ДД`; null — без срока. */
  validUntil: string | null;
  /** Телефон в КП (партнёра или отдельный); null или нет — как на сайте. */
  phone?: string | null;
  /** «Заморозка» на лето в вариантах СЕТАП; нет — включена. */
  freeze?: boolean;
};

/** Переменные КП для клиента: компания и сфера — из карточки, подпись — сотрудник. */
export async function buildClientProposalVars(
  organizationId: string,
  input: ClientProposalInput,
  senderUserId: string,
): Promise<{ vars: ProposalVars; warnings: string[]; companyName: string } | null> {
  const [org, block, sender] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { type: true } }),
    loadDocumentOrgBlock(organizationId),
    staffSender(senderUserId),
  ]);
  if (!org || !block) return null;
  const sphere = isProposalSphere(org.type) ? org.type : "other";
  const companyName = block.org.shortName;
  const resolved = await resolveProposalForm({ sphere, companyName, promoCode: proposalPromoCode(input) }, { sender: null });
  return {
    companyName,
    warnings: resolved.warnings,
    vars: {
      ...resolved.vars,
      layout: input.layout,
      plan: input.plan,
      addressee: input.addressee,
      greeting: input.greeting,
      extras: input.extras,
      individual: input.individual,
      about: input.about,
      included: input.included,
      validUntil: input.validUntil,
      phone: input.phone ?? null,
      freeze: input.freeze !== false,
      sender: { name: sender.name, position: sender.position, phone: sender.phone, email: sender.email },
    },
  };
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * «Запрос информации» в Excel для клиента (2026-12-11): организация — из
 * карточки, продавец и ИНН — из реквизитов ROOT, телефон — как в КП (окно).
 */
export async function renderClientInfoRequest(
  organizationId: string,
  phone: string | null,
): Promise<{ bytes: Buffer; fileName: string; contentType: string } | null> {
  const [block, requisites] = await Promise.all([loadDocumentOrgBlock(organizationId), readPlatformRequisites().catch(() => null)]);
  if (!block) return null;
  const companyName = block.org.shortName;
  const bytes = await renderInfoRequestXlsx({
    companyName,
    seller: { name: requisites?.nameShort?.trim() || requisites?.nameFull?.trim() || "СЕТАП", inn: requisites?.inn?.trim() || null },
    phone,
  });
  return { bytes, fileName: infoRequestFileName(companyName), contentType: XLSX_TYPE };
}

export async function renderClientProposal(organizationId: string, input: ClientProposalInput, senderUserId: string) {
  const built = await buildClientProposalVars(organizationId, input, senderUserId);
  if (!built) return null;
  const { bytes, summary } = await renderProposalPdfAndSummary(built.vars);
  return { bytes, summary, fileName: proposalFileName(built.companyName), warnings: built.warnings, vars: built.vars };
}

/** Выбранного в окне получателя в Telegram/MAX нет среди сотрудников клиента (страница устарела). */
export class ProposalRecipientError extends Error {
  constructor() {
    super("Получатель в Telegram или MAX не найден — обновите страницу");
    this.name = "ProposalRecipientError";
  }
}

type MessengerPerson = { id: string; name: string; telegramChatId: string | null; maxIdentity: { privateChatId: string } | null };

/** Сотрудники клиента для отправки в мессенджеры; чужой или неактивный id — `ProposalRecipientError`. */
async function messengerPeople(organizationId: string, ids: readonly string[]): Promise<Map<string, MessengerPerson>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const users: MessengerPerson[] = await db.user.findMany({
    where: { id: { in: unique }, organizationId, isActive: true, archivedAt: null, isRoot: false },
    select: { id: true, name: true, telegramChatId: true, maxIdentity: { select: { privateChatId: true } } },
  });
  if (users.length !== unique.length) throw new ProposalRecipientError();
  return new Map(users.map((user) => [user.id, user]));
}

export type ClientProposalSendResult = {
  /** Письмо; null — почтой не отправляли. */
  result: StaffEmailResult | null;
  telegram: MessengerOutcome[];
  max: MessengerOutcome[];
  warnings: string[];
  /** Ссылка КП; null — ничего не ушло (строка удалена). */
  linkId: string | null;
  /** Куда КП действительно ушло: адреса почты, имена в Telegram и MAX. */
  delivered: { email: string[]; telegram: string[]; max: string[] };
};

function outcomeWarnings(channel: string, outcomes: readonly MessengerOutcome[]): string[] {
  return outcomes.flatMap((outcome) =>
    outcome.ok ? (outcome.warning ? [`${channel} — ${outcome.name}: ${outcome.warning}`] : []) : [`${channel} — ${outcome.name}: ${outcome.error}`],
  );
}

/**
 * Отправка КП (2026-12-05 — по каналам): перед отправкой создаётся веб-версия
 * (`ClientProposalLink`, её ссылка — в письме и в сообщениях), затем письмо
 * (если выбраны адреса), Telegram и MAX — каждому сотруднику клиента. PDF
 * прикладывается, только если отмечено «Приложить PDF-копию». Что ушло —
 * каналы ссылки (`setProposalLinkChannels`); не ушло ничего — строка
 * удаляется, и ссылка перестаёт работать. Письмо упало с ошибкой — тоже.
 */
export async function sendClientProposal(args: {
  organizationId: string;
  input: ClientProposalInput;
  senderUserId: string;
  email: { to: string[]; subject: string } | null;
  message: string;
  telegram: string[];
  max: string[];
  attachPdf: boolean;
  /** Приложить к письму «Запрос информации» в Excel (2026-12-11). */
  attachRequest?: boolean;
}): Promise<ClientProposalSendResult | null> {
  const rendered = await renderClientProposal(args.organizationId, args.input, args.senderUserId);
  if (!rendered) return null;
  const people = await messengerPeople(args.organizationId, [...args.telegram, ...args.max]);
  const linkId = await createProposalLink({
    organizationId: args.organizationId,
    vars: rendered.vars,
    sentById: args.senderUserId,
    sentByName: rendered.vars.sender?.name ?? null,
  });
  const url = proposalLinkUrl(linkId);
  const pdf = args.attachPdf ? { bytes: rendered.bytes, filename: rendered.fileName } : null;
  let result: StaffEmailResult | null = null;
  if (args.email && args.email.to.length > 0) {
    const request = args.attachRequest ? await renderClientInfoRequest(args.organizationId, rendered.vars.phone ?? null) : null;
    // «Email» (2026-12-11): письмо и есть КП — своя вёрстка вместо обложки со ссылкой.
    const setupEmail =
      rendered.vars.layout === "email"
        ? await renderSetupEmailForVars(rendered.vars, { web: url, message: args.message, attachment: pdf ? pdf.filename : null })
        : null;
    let body: { html: string; text: string };
    if (setupEmail) body = { html: setupEmail.html, text: setupEmail.text };
    else {
      const letter = clientProposalEmail({ message: args.message, url, summary: rendered.summary, attachment: pdf ? pdf.filename : null });
      body = { html: renderEmailLayout(letter.heading, letter.bodyHtml, null, { preheader: letter.preheader }), text: letter.text };
    }
    try {
      result = await sendStaffEmail({
        senderUserId: args.senderUserId,
        to: args.email.to,
        subject: args.email.subject,
        html: body.html,
        text: body.text,
        attachments: [
          ...(pdf ? [{ filename: pdf.filename, content: pdf.bytes, contentType: "application/pdf" }] : []),
          ...(request ? [{ filename: request.fileName, content: request.bytes, contentType: request.contentType }] : []),
        ],
      });
    } catch (error) {
      await deleteProposalLink(linkId);
      throw error;
    }
  }
  const telegram: MessengerOutcome[] = [];
  for (const id of [...new Set(args.telegram)]) {
    const person = people.get(id);
    if (!person) continue;
    telegram.push(await sendProposalTelegram({ userId: id, name: person.name, chatId: person.telegramChatId }, { organizationId: args.organizationId, message: args.message, url, pdf }));
  }
  const max: MessengerOutcome[] = [];
  for (const id of [...new Set(args.max)]) {
    const person = people.get(id);
    if (!person) continue;
    max.push(await sendProposalMax({ userId: id, name: person.name, chatId: person.maxIdentity?.privateChatId ?? null }, { message: args.message, url, pdf }));
  }
  const delivered = {
    email: result?.ok && args.email ? args.email.to : [],
    telegram: telegram.filter((outcome) => outcome.ok).map((outcome) => outcome.name),
    max: max.filter((outcome) => outcome.ok).map((outcome) => outcome.name),
  };
  const warnings = [
    ...rendered.warnings,
    ...(result && !result.ok ? [`Почта: ${result.error}`] : []),
    ...outcomeWarnings("Telegram", telegram),
    ...outcomeWarnings("MAX", max),
  ];
  if (delivered.email.length + delivered.telegram.length + delivered.max.length === 0) {
    await deleteProposalLink(linkId);
    return { result, telegram, max, warnings, linkId: null, delivered };
  }
  const channels: ProposalLinkChannels = { ...delivered, link: false };
  await setProposalLinkChannels(linkId, channels);
  return { result, telegram, max, warnings, linkId, delivered };
}

/**
 * «Скопировать ссылку» (2026-12-05): веб-версия КП без отправки — та же строка
 * `ClientProposalLink` с каналом «ссылка». Лист рисуется заранее: не
 * помещается на A4 — `ProposalOverflowError`, ссылки нет.
 */
export async function createClientProposalLink(
  organizationId: string,
  input: ClientProposalInput,
  senderUserId: string,
): Promise<{ linkId: string; url: string; warnings: string[] } | null> {
  const rendered = await renderClientProposal(organizationId, input, senderUserId);
  if (!rendered) return null;
  const linkId = await createProposalLink({
    organizationId,
    vars: rendered.vars,
    sentById: senderUserId,
    sentByName: rendered.vars.sender?.name ?? null,
    channels: { email: [], telegram: [], max: [], link: true },
  });
  return { linkId, url: proposalLinkUrl(linkId), warnings: rendered.warnings };
}

/**
 * После удачной отправки: индивидуальные цены КП — для «Счёта клиенту»;
 * КП без них очищает сохранённые (счёт снова по прайсу).
 */
export async function saveIndividualPrices(organizationId: string, input: ClientProposalInput, sentBy: string | null): Promise<void> {
  const individual = input.individual;
  const value: IndividualPrices | null = individual
    ? {
        plan: input.plan,
        cycle: individual.cycle,
        tiers: individual.tiers,
        objects: individual.objects ?? null,
        sentAt: new Date().toISOString(),
        sentBy,
      }
    : null;
  await db.organization.update({
    where: { id: organizationId },
    data: { individualPricesJson: value ? (value as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
  });
}

// ───────────────────────────── счёт ─────────────────────────────

/**
 * Счёт из карточки: тот же `createInvoiceOrder`, что у кнопки клиента в
 * кабинете (сумма по тарифу и виду перехода — `quoteCheckout`, один
 * действующий счёт на подписку). Плательщик — владелец организации.
 */
export const INDIVIDUAL_PRICES_MISSING = "Индивидуальные цены не сохранены: отправьте клиенту КП с индивидуальными ценами";

export async function issueClientInvoice(args: {
  organizationId: string;
  tier: PaidTier;
  cycle: BillingCycle;
  points: number;
  promoCode: string | null;
  payerEmail: string | null;
  issuedByUserId: string;
  /** По индивидуальным ценам последнего КП (сервер берёт их сам из организации). */
  individual: boolean;
  /** Галочка «Списать с баланса» (по умолчанию в окне — стоит). */
  useBalance?: boolean;
}) {
  let prices: IndividualPrices | null = null;
  if (args.individual) {
    const org = await db.organization.findUnique({ where: { id: args.organizationId }, select: { individualPricesJson: true } });
    prices = normalizeIndividualPrices(org?.individualPricesJson);
    if (!prices) return { ok: false as const, status: 409, error: INDIVIDUAL_PRICES_MISSING };
  }
  const points = normalizePoints(args.points);
  const contacts = await loadClientContacts(args.organizationId);
  const owner = contacts?.owner ?? null;
  const ownerLogin = owner ? await db.user.findUnique({ where: { id: owner.id }, select: { email: true } }) : null;
  const result = await createInvoiceOrder({
    organizationId: args.organizationId,
    userId: owner?.id ?? args.issuedByUserId,
    email: args.payerEmail || owner?.email || ownerLogin?.email || "",
    target: { tier: args.tier, cycle: args.cycle, points },
    promoCode: prices ? null : args.promoCode,
    allowIndividual: true,
    individual: prices,
    useBalance: args.useBalance === true,
    createdByUserId: args.issuedByUserId,
  });
  if (!result.ok) return result;
  return { ...result, individualPriceRub: prices ? individualPointPriceRub(prices.tiers, points) : null };
}

/** Разовый счёт на услугу из карточки клиента; плательщик — как у счёта на подписку. */
export async function issueClientServiceInvoice(args: {
  organizationId: string;
  line: ServiceLine;
  payerEmail: string | null;
  issuedByUserId: string;
  useBalance?: boolean;
  /** Заявка из каталога, которой сотрудник назначил цену («Выставить»). */
  serviceRequestId?: string | null;
}) {
  const contacts = await loadClientContacts(args.organizationId);
  const owner = contacts?.owner ?? null;
  const ownerLogin = owner ? await db.user.findUnique({ where: { id: owner.id }, select: { email: true } }) : null;
  return createServiceInvoiceOrder({
    organizationId: args.organizationId,
    userId: owner?.id ?? args.issuedByUserId,
    email: args.payerEmail || owner?.email || ownerLogin?.email || "",
    line: args.line,
    useBalance: args.useBalance === true,
    createdByUserId: args.issuedByUserId,
    serviceRequestId: args.serviceRequestId ?? null,
  });
}

export async function sendClientInvoice(args: {
  organizationId: string;
  orderId: number;
  to: string[];
  subject: string | null;
  message: string | null;
  senderUserId: string;
  /** Без факсимиле и печати в приложенном PDF. */
  plain?: boolean;
  /** На фирменном бланке СЕТАП. */
  branded?: boolean;
}): Promise<{ ok: false; status: number; error: string } | { ok: true; result: StaffEmailResult; fileName: string }> {
  const rendered = await renderInvoice(args.orderId, { plain: args.plain, branded: args.branded });
  if (!rendered || rendered.order.organizationId !== args.organizationId) return { ok: false, status: 404, error: "Счёт не найден" };
  const { order, pdf } = rendered;
  if (order.status === "cancelled") return { ok: false, status: 409, error: "Счёт отменён — выставьте новый" };
  const block = await loadDocumentOrgBlock(args.organizationId);
  const amount = `${Number(order.amountRub).toLocaleString("ru-RU")} ₽`;
  const subject = args.subject?.trim() || defaultInvoiceSubject(String(order.id));
  const message = args.message?.trim() || defaultInvoiceMessage({ number: String(order.id), amount, companyName: block?.org.shortName ?? "" });
  const fileName = invoiceFilename(String(order.id)).utf8;
  const html = renderEmailLayout(subject, `${messageHtml(message)}<p style="margin:18px 0 0;font-size:13px;color:#6f7282">Вложение: ${fileName}</p>`);
  const result = await sendStaffEmail({
    senderUserId: args.senderUserId,
    to: args.to,
    subject,
    html,
    attachments: [{ filename: fileName, content: pdf, contentType: "application/pdf" }],
  });
  return { ok: true, result, fileName };
}
