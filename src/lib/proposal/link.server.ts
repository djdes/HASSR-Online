import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

import { verifyProposalLinkToken } from "./link";
import type { ProposalVars } from "./types";
import { normalizeProposalVars } from "./vars";

/**
 * Веб-версия отправленного КП (2026-12-04): строка `ClientProposalLink`
 * создаётся перед отправкой письма (ссылка — в письме), удаляется, если
 * письмо не ушло; страница `/kp/c/<токен>` рисует лист из сохранённых
 * переменных, а маячок считает открытия клиента — сотрудников панели нет.
 */

export async function createProposalLink(args: {
  organizationId: string;
  vars: ProposalVars;
  sentById: string;
  sentByName: string | null;
}): Promise<string> {
  // Даты (срок промокода) — строками ISO: так их и читает `normalizeProposalVars`.
  const vars = JSON.parse(JSON.stringify(normalizeProposalVars(args.vars))) as Prisma.InputJsonValue;
  const row = await db.clientProposalLink.create({
    data: { organizationId: args.organizationId, vars, sentById: args.sentById, sentByName: args.sentByName },
    select: { id: true },
  });
  return row.id;
}

export async function deleteProposalLink(id: string): Promise<void> {
  await db.clientProposalLink.deleteMany({ where: { id } });
}

export async function loadProposalLink(token: string): Promise<{ id: string; organizationId: string; vars: ProposalVars; sentAt: Date } | null> {
  const id = verifyProposalLinkToken(token);
  if (!id) return null;
  const row = await db.clientProposalLink.findUnique({ where: { id } });
  if (!row || !row.vars || typeof row.vars !== "object" || Array.isArray(row.vars)) return null;
  return { id: row.id, organizationId: row.organizationId, vars: normalizeProposalVars(row.vars as unknown as ProposalVars), sentAt: row.sentAt };
}

/** Открытие ссылки: испорченная или удалённая — "invalid", сотрудник панели — "staff" (не считаем). */
export async function registerProposalOpen(token: string, viewer: { staff: boolean }, now: Date = new Date()): Promise<"invalid" | "staff" | "counted"> {
  const id = verifyProposalLinkToken(token);
  if (!id) return "invalid";
  if (viewer.staff) return "staff";
  const updated = await db.clientProposalLink.updateMany({ where: { id }, data: { openCount: { increment: 1 }, lastOpenedAt: now } });
  if (updated.count === 0) return "invalid";
  await db.clientProposalLink.updateMany({ where: { id, firstOpenedAt: null }, data: { firstOpenedAt: now } });
  return "counted";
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
