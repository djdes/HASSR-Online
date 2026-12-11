import { deliverableEmail } from "@/lib/client-documents";
import { db } from "@/lib/db";
import { renderEmailLayout, sendRawEmail } from "@/lib/email";
import { TIER_NAMES } from "@/lib/plan-catalog";
import type { TierId } from "@/lib/tariff-plans";
import { sendTelegramMessage } from "@/lib/telegram";

import { isProposalLayout } from "./layouts";
import { proposalAppOrigin } from "./token";
import type { ProposalLayout } from "./types";

/**
 * Клиент впервые открыл КП по ссылке (2026-12-05) — сообщение тому, кто КП
 * отправил: в Telegram, если он его привязал, иначе письмом на настоящий
 * адрес (служебный «…@….local» — никому). Компания, время по Москве, вариант
 * и тариф этого КП, ссылка на карточку клиента. Ошибки пишутся в лог и ничего
 * не ломают: маячок клиента ответил раньше (`after` в роуте маячка).
 */

export type ProposalOpenedNotice = "telegram" | "email" | "skipped";

const PLATFORM_ORG_ID = () => process.env.PLATFORM_ORG_ID || "platform";

/** Названия вариантов — как в выпадающем списке окна КП. */
const LAYOUT_LABELS: Record<ProposalLayout, string> = {
  detailed: "Подробно",
  short: "Коротко",
  faq: "Вопросы и ответы",
  letter: "Письмо",
  full: "Подробная",
  brief: "Краткое",
  cold: "Холодная рассылка",
  email: "Email",
  full2: "Подробная V2",
};

const HEADING = "Клиент открыл КП";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function moscowParts(at: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

/** «05.12.2026» по Москве. */
function moscowDate(at: Date): string {
  const p = moscowParts(at);
  return `${p.day}.${p.month}.${p.year}`;
}

/** «05.12.2026, 14:30 МСК». */
function moscowDateTime(at: Date): string {
  const p = moscowParts(at);
  return `${p.day}.${p.month}.${p.year}, ${p.hour}:${p.minute} МСК`;
}

export function proposalOpenedText(args: {
  company: string | null;
  openedAt: Date;
  sentAt: Date;
  layoutLabel: string;
  planName: string;
  cardUrl: string;
}): { subject: string; telegramHtml: string; emailHtmlBody: string; text: string } {
  const company = args.company?.trim() || null;
  const line = `${moscowDateTime(args.openedAt)} · КП от ${moscowDate(args.sentAt)}: «${args.layoutLabel}», тариф «${args.planName}»`;
  const href = escapeHtml(args.cardUrl);
  const telegramHtml = [
    `<b>${HEADING}</b>`,
    ...(company ? [escapeHtml(company)] : []),
    escapeHtml(line),
    `<a href="${href}">Карточка клиента</a>`,
  ].join("\n");
  const emailHtmlBody = [
    ...(company ? [`<p style="margin:0 0 6px;font-size:16px;font-weight:700;color:#0b1024">${escapeHtml(company)}</p>`] : []),
    `<p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#3c4053">${escapeHtml(line)}</p>`,
    `<p style="margin:0"><a href="${href}" style="color:#3848c7;font-weight:600">Карточка клиента</a></p>`,
  ].join("");
  const text = [HEADING, ...(company ? [company] : []), line, `Карточка клиента: ${args.cardUrl}`].join("\n");
  return { subject: company ? `${HEADING} — ${company}` : HEADING, telegramHtml, emailHtmlBody, text };
}

function readVars(value: unknown): { company: string | null; layout: ProposalLayout; plan: string } {
  const vars = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const company = typeof vars.companyName === "string" && vars.companyName.trim() ? vars.companyName.trim() : null;
  const layout = isProposalLayout(vars.layout) ? vars.layout : "detailed";
  const planId = typeof vars.plan === "string" && Object.hasOwn(TIER_NAMES, vars.plan) ? (vars.plan as TierId) : "standard";
  return { company, layout, plan: TIER_NAMES[planId] };
}

export async function notifyProposalOpened(linkId: string, now: Date = new Date()): Promise<ProposalOpenedNotice> {
  try {
    const link = await db.clientProposalLink.findUnique({
      where: { id: linkId },
      select: { id: true, organizationId: true, vars: true, sentAt: true, sentById: true },
    });
    if (!link?.sentById) return "skipped";
    const sender = await db.user.findUnique({
      where: { id: link.sentById },
      select: { isActive: true, archivedAt: true, telegramChatId: true, email: true, contactEmail: true },
    });
    if (!sender || !sender.isActive || sender.archivedAt) return "skipped";
    const vars = readVars(link.vars);
    let company = vars.company;
    if (!company) {
      const organization = await db.organization.findUnique({ where: { id: link.organizationId }, select: { name: true } });
      company = organization?.name?.trim() || null;
    }
    const text = proposalOpenedText({
      company,
      openedAt: now,
      sentAt: link.sentAt,
      layoutLabel: LAYOUT_LABELS[vars.layout],
      planName: vars.plan,
      cardUrl: `${proposalAppOrigin()}/root/organizations/${encodeURIComponent(link.organizationId)}`,
    });
    if (sender.telegramChatId) {
      const sent = await sendTelegramMessage(sender.telegramChatId, text.telegramHtml, {
        delivery: { organizationId: PLATFORM_ORG_ID(), kind: "admin:proposal_opened", dedupeKey: `proposal_opened:${link.id}` },
      });
      if (sent) return "telegram";
    }
    const to = deliverableEmail(sender.contactEmail) ?? deliverableEmail(sender.email);
    if (!to) return "skipped";
    const sent = await sendRawEmail(to, text.subject, renderEmailLayout(HEADING, text.emailHtmlBody), { text: text.text });
    return sent ? "email" : "skipped";
  } catch (error) {
    console.error("[kp-link] first-open notice failed", error instanceof Error ? error.message : "unknown");
    return "skipped";
  }
}
