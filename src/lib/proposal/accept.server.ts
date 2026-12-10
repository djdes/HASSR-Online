import type { Prisma } from "@prisma/client";

import { createCrmTask, notifyTaskAssignee } from "@/lib/crm/tasks.server";
import { db } from "@/lib/db";
import { createInvoiceOrder } from "@/lib/invoices/service";
import { TIER_NAMES } from "@/lib/plan-catalog";
import { loadClientContacts } from "@/lib/root-client-card.server";
import { MAX_POINTS, isPaidTier, type BillingCycle, type PaidTier } from "@/lib/tariff-plans";

import { PROPOSAL_FOLLOWUP_KEY } from "./followup";
import { proposalLinkUrl } from "./link";
import { loadProposalLink } from "./link.server";
import type { ProposalVars } from "./types";

/**
 * «Принять предложение» в веб-версии КП (2026-12-10): клиент указывает,
 * сколько объектов подключает (и период оплаты, если в КП нет
 * индивидуальных цен), — система сразу выставляет счёт по ценам этого КП и
 * отдаёт его PDF по той же ссылке (`/kp/c/<токен>/invoice`). Отправителю КП —
 * задача CRM «Клиент принял КП» с уведомлением; не вышло выставить счёт (нет
 * ИНН, реквизитов, больше 500 объектов) — принятие всё равно сохраняется, а в
 * задаче — «выставите счёт вручную». Повторное нажатие ничего не меняет.
 */

export type ProposalAcceptInput = {
  objects: number;
  cycle: BillingCycle;
  name: string | null;
  phone: string | null;
  comment: string | null;
};

/** Что видит клиент после принятия. */
export type ProposalAcceptState = {
  acceptedAt: string;
  objects: number;
  invoice: { number: string; amountRub: number } | null;
};

export type ProposalAcceptResult = { ok: true; state: ProposalAcceptState; created: boolean } | { ok: false; status: number; error: string };

const MSK_DATE = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric" });

function rub(value: number): string {
  return `${value.toLocaleString("ru-RU")} ₽`;
}

function readAcceptance(value: unknown): { objects: number } {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return { objects: typeof raw.objects === "number" && raw.objects > 0 ? raw.objects : 1 };
}

/** Принятие ссылки (для страницы): нет — null. */
export async function loadProposalAcceptance(linkId: string): Promise<ProposalAcceptState | null> {
  const row = await db.clientProposalLink.findUnique({
    where: { id: linkId },
    select: { acceptedAt: true, acceptance: true, acceptedOrderId: true },
  });
  if (!row?.acceptedAt) return null;
  const order = row.acceptedOrderId
    ? await db.paymentOrder.findUnique({ where: { id: row.acceptedOrderId }, select: { id: true, amountRub: true, status: true } })
    : null;
  return {
    acceptedAt: row.acceptedAt.toISOString(),
    objects: readAcceptance(row.acceptance).objects,
    invoice: order && order.status !== "cancelled" ? { number: String(order.id), amountRub: Number(order.amountRub) } : null,
  };
}

/** Счёт по ценам КП: индивидуальные — сумма по ним, иначе прайс тарифа КП с его промокодом. */
async function issueAcceptedInvoice(
  organizationId: string,
  vars: ProposalVars,
  input: ProposalAcceptInput,
  fallbackUserId: string | null,
): Promise<{ ok: true; orderId: number; amountRub: number } | { ok: false; error: string }> {
  if (input.objects > MAX_POINTS) return { ok: false, error: `больше ${MAX_POINTS} объектов — счёт выставит менеджер` };
  const plan: PaidTier = vars.plan && isPaidTier(vars.plan) ? vars.plan : "standard";
  const individual = vars.individual ?? null;
  const cycle: BillingCycle = individual ? individual.cycle : input.cycle;
  const contacts = await loadClientContacts(organizationId);
  const owner = contacts?.owner ?? null;
  const userId = owner?.id ?? fallbackUserId;
  if (!userId) return { ok: false, error: "у клиента нет владельца кабинета" };
  const ownerLogin = owner ? await db.user.findUnique({ where: { id: owner.id }, select: { email: true } }) : null;
  const result = await createInvoiceOrder({
    organizationId,
    userId,
    email: owner?.email || ownerLogin?.email || "",
    target: { tier: plan, cycle, points: input.objects },
    promoCode: individual ? null : (vars.promo?.code ?? null),
    allowIndividual: true,
    individual: individual ? { plan, cycle, tiers: individual.tiers } : null,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, orderId: result.order.id, amountRub: Number(result.order.amountRub) };
}

export async function acceptProposal(token: string, input: ProposalAcceptInput, now: Date = new Date()): Promise<ProposalAcceptResult> {
  const link = await loadProposalLink(token);
  if (!link) return { ok: false, status: 404, error: "Ссылка недействительна" };
  const acceptance = { objects: input.objects, cycle: input.cycle, name: input.name, phone: input.phone, comment: input.comment };
  // Одно принятие на ссылку: второе нажатие (или две вкладки) получает то, что уже есть.
  const claimed = await db.clientProposalLink.updateMany({
    where: { id: link.id, acceptedAt: null, revokedAt: null },
    data: { acceptedAt: now, acceptance: acceptance as Prisma.InputJsonValue },
  });
  if (claimed.count === 0) {
    const state = await loadProposalAcceptance(link.id);
    return state ? { ok: true, state, created: false } : { ok: false, status: 404, error: "Ссылка недействительна" };
  }

  const row = await db.clientProposalLink.findUnique({ where: { id: link.id }, select: { sentById: true } });
  let invoice: ProposalAcceptState["invoice"] = null;
  let invoiceError: string | null = null;
  try {
    const issued = await issueAcceptedInvoice(link.organizationId, link.vars, input, row?.sentById ?? null);
    if (issued.ok) {
      invoice = { number: String(issued.orderId), amountRub: issued.amountRub };
      await db.clientProposalLink.update({ where: { id: link.id }, data: { acceptedOrderId: issued.orderId } });
    } else invoiceError = issued.error;
  } catch (error) {
    console.error("[kp-accept] invoice failed", error instanceof Error ? error.message : "unknown");
    invoiceError = "сбой при выставлении счёта";
  }
  if (invoiceError) {
    await db.clientProposalLink.update({
      where: { id: link.id },
      data: { acceptance: { ...acceptance, invoiceError } as Prisma.InputJsonValue },
    });
  }

  await notifyAccepted({ link, sentById: row?.sentById ?? null, input, invoice, invoiceError, now }).catch((error) => {
    console.error("[kp-accept] task failed", error instanceof Error ? error.message : "unknown");
  });
  console.info(`[kp-accept] link=${link.id} objects=${input.objects} invoice=${invoice?.number ?? "none"}`);
  return { ok: true, state: { acceptedAt: now.toISOString(), objects: input.objects, invoice }, created: true };
}

/** Задача отправителю КП (без него — РОП) и закрытие «Перезвонить по КП» этой ссылки. */
async function notifyAccepted(args: {
  link: { id: string; organizationId: string; vars: ProposalVars; sentAt: Date };
  sentById: string | null;
  input: ProposalAcceptInput;
  invoice: ProposalAcceptState["invoice"];
  invoiceError: string | null;
  now: Date;
}) {
  const { link, input } = args;
  const company = link.vars.companyName?.trim() || (await db.organization.findUnique({ where: { id: link.organizationId }, select: { name: true } }))?.name || "клиент";
  const assignee = args.sentById ? await db.user.findFirst({ where: { id: args.sentById, isActive: true, archivedAt: null }, select: { id: true } }) : null;
  const plan = link.vars.plan && isPaidTier(link.vars.plan) ? TIER_NAMES[link.vars.plan] : TIER_NAMES.standard;
  const note = [
    `КП от ${MSK_DATE.format(link.sentAt)}, тариф «${plan}». Объектов: ${input.objects}${link.vars.individual ? "" : `, оплата ${input.cycle === "year" ? "за год" : "помесячно"}`}.`,
    args.invoice
      ? `Счёт № ${args.invoice.number} на ${rub(args.invoice.amountRub)} выставлен автоматически — клиент скачал его со страницы КП.`
      : `Счёт не выставлен: ${args.invoiceError ?? "причина неизвестна"}. Выставите его вручную в карточке клиента.`,
    input.name || input.phone ? `Контакт: ${[input.name, input.phone].filter(Boolean).join(", ")}.` : null,
    input.comment ? `Комментарий: ${input.comment}` : null,
    `КП: ${proposalLinkUrl(link.id)}`,
  ]
    .filter(Boolean)
    .join("\n");
  const task = await createCrmTask({
    kind: "proposal_accepted",
    title: `Клиент принял КП: ${company}`,
    note,
    organizationId: link.organizationId,
    assigneeId: assignee?.id ?? null,
    dueAt: args.now,
    dedupeKey: `kp:accepted:${link.id}`,
  });
  if (task) await notifyTaskAssignee(task);
  // КП принято — звонить «по КП» уже не нужно.
  await db.crmTask.updateMany({
    where: { dedupeKey: PROPOSAL_FOLLOWUP_KEY(link.id), status: { in: ["open", "waiting"] } },
    data: { status: "done", result: "Клиент принял КП", closedAt: args.now },
  });
}
