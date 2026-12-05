import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

import { isProposalLayout } from "./layouts";
import { proposalLinkUrl, verifyProposalLinkToken } from "./link";
import type { ProposalLayout, ProposalPlan, ProposalVars } from "./types";
import { normalizeProposalVars } from "./vars";

/**
 * Веб-версия отправленного КП (2026-12-04): строка `ClientProposalLink`
 * создаётся перед отправкой письма (ссылка — в письме), удаляется, если
 * письмо не ушло; страница `/kp/c/<токен>` рисует лист из сохранённых
 * переменных, а маячок считает открытия клиента — сотрудников панели нет.
 *
 * 2026-12-05: КП уходит и в Telegram/MAX, и просто ссылкой («Скопировать
 * ссылку»), — у строки есть каналы (`channels`: кому ушло), её можно отключить
 * (`revokedAt`: ссылка и PDF перестают открываться), по строкам — история
 * «Отправленные КП» в окне, а первое открытие клиента — повод для уведомления.
 */

/** Кому ушло КП этой ссылкой: адреса почты, имена в Telegram и MAX, ссылка без отправки. */
export type ProposalLinkChannels = { email: string[]; telegram: string[]; max: string[]; link: boolean };

function channelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item.length <= 254)
    .slice(0, 20);
}

/** Каналы из JSON строки; не объект — null (старые строки — до 2026-12-05). */
export function normalizeLinkChannels(value: unknown): ProposalLinkChannels | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return { email: channelNames(raw.email), telegram: channelNames(raw.telegram), max: channelNames(raw.max), link: raw.link === true };
}

export async function createProposalLink(args: {
  organizationId: string;
  vars: ProposalVars;
  sentById: string;
  sentByName: string | null;
  channels?: ProposalLinkChannels | null;
}): Promise<string> {
  // Даты (срок промокода) — строками ISO: так их и читает `normalizeProposalVars`.
  const vars = JSON.parse(JSON.stringify(normalizeProposalVars(args.vars))) as Prisma.InputJsonValue;
  const channels = args.channels ? { channels: args.channels as unknown as Prisma.InputJsonValue } : {};
  const row = await db.clientProposalLink.create({
    data: { organizationId: args.organizationId, vars, sentById: args.sentById, sentByName: args.sentByName, ...channels },
    select: { id: true },
  });
  return row.id;
}

/** После отправки: каналы, куда КП действительно ушло. */
export async function setProposalLinkChannels(id: string, channels: ProposalLinkChannels): Promise<void> {
  await db.clientProposalLink.updateMany({ where: { id }, data: { channels: channels as unknown as Prisma.InputJsonValue } });
}

/** Отключить ссылку организации: true — отключили сейчас; чужая, нет такой или уже отключена — false. */
export async function revokeProposalLink(organizationId: string, id: string, now: Date = new Date()): Promise<boolean> {
  const updated = await db.clientProposalLink.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: now } });
  return updated.count > 0;
}

export async function deleteProposalLink(id: string): Promise<void> {
  await db.clientProposalLink.deleteMany({ where: { id } });
}

export async function loadProposalLink(token: string): Promise<{ id: string; organizationId: string; vars: ProposalVars; sentAt: Date } | null> {
  const id = verifyProposalLinkToken(token);
  if (!id) return null;
  const row = await db.clientProposalLink.findUnique({ where: { id } });
  if (!row || row.revokedAt || !row.vars || typeof row.vars !== "object" || Array.isArray(row.vars)) return null;
  return { id: row.id, organizationId: row.organizationId, vars: normalizeProposalVars(row.vars as unknown as ProposalVars), sentAt: row.sentAt };
}

/**
 * Открытие ссылки: испорченная, удалённая или отключённая — "invalid",
 * сотрудник панели — "staff" (не считаем), первое открытие клиента — "first"
 * (отправителю — уведомление), следующие — "counted".
 */
export async function registerProposalOpen(
  token: string,
  viewer: { staff: boolean },
  now: Date = new Date(),
): Promise<"invalid" | "staff" | "counted" | "first"> {
  const id = verifyProposalLinkToken(token);
  if (!id) return "invalid";
  if (viewer.staff) return "staff";
  const updated = await db.clientProposalLink.updateMany({ where: { id, revokedAt: null }, data: { openCount: { increment: 1 }, lastOpenedAt: now } });
  if (updated.count === 0) return "invalid";
  const first = await db.clientProposalLink.updateMany({ where: { id, firstOpenedAt: null }, data: { firstOpenedAt: now } });
  return first.count > 0 ? "first" : "counted";
}

/** Последняя отправленная ссылка организации — для плитки КП в карточке. */
export async function lastProposalLink(organizationId: string): Promise<{ sentAt: string; openCount: number; lastOpenedAt: string | null } | null> {
  const row = await db.clientProposalLink.findFirst({
    where: { organizationId },
    orderBy: { sentAt: "desc" },
    select: { sentAt: true, openCount: true, lastOpenedAt: true },
  });
  if (!row) return null;
  return { sentAt: row.sentAt.toISOString(), openCount: row.openCount, lastOpenedAt: row.lastOpenedAt?.toISOString() ?? null };
}

/** Строка истории «Отправленные КП» в окне «КП для …». */
export type ProposalHistoryItem = {
  id: string;
  url: string;
  pdfUrl: string;
  sentAt: string;
  sentByName: string | null;
  layout: ProposalLayout;
  plan: ProposalPlan;
  /** null — строка до 2026-12-05 (почту подставляет контекст из аудита). */
  channels: ProposalLinkChannels | null;
  openCount: number;
  lastOpenedAt: string | null;
  revokedAt: string | null;
};

/** Последние ссылки организации, новые сверху. */
export async function listProposalHistory(organizationId: string, limit = 10): Promise<ProposalHistoryItem[]> {
  const rows = await db.clientProposalLink.findMany({
    where: { organizationId },
    orderBy: { sentAt: "desc" },
    take: limit,
    select: { id: true, vars: true, sentAt: true, sentByName: true, channels: true, openCount: true, lastOpenedAt: true, revokedAt: true },
  });
  return rows.map((row) => {
    const vars = row.vars && typeof row.vars === "object" && !Array.isArray(row.vars) ? (row.vars as Record<string, unknown>) : {};
    const url = proposalLinkUrl(row.id);
    return {
      id: row.id,
      url,
      pdfUrl: `${url}/pdf`,
      sentAt: row.sentAt.toISOString(),
      sentByName: row.sentByName,
      layout: isProposalLayout(vars.layout) ? vars.layout : "detailed",
      plan: vars.plan === "premium" || vars.plan === "vip" ? vars.plan : "standard",
      channels: normalizeLinkChannels(row.channels),
      openCount: row.openCount,
      lastOpenedAt: row.lastOpenedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    };
  });
}
