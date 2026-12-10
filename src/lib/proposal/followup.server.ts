import { createCrmTask, notifyTaskAssignee } from "@/lib/crm/tasks.server";
import { db } from "@/lib/db";

import { PROPOSAL_FOLLOWUP_DAYS, PROPOSAL_FOLLOWUP_KEY, needsProposalFollowup, proposalFollowupWindow } from "./followup";
import { proposalLinkUrl } from "./link";

/**
 * Крон «Перезвонить по КП» (шаг `/api/cron/crm`, раз в 5 минут): КП, которые
 * клиент открыл 3–14 дней назад, не принял, не ответил и не оплатил, — задача
 * отправителю КП (неактивен — РОП). Задача одна на ссылку (`dedupeKey`).
 */

const MSK_DATE = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric" });

export async function runProposalFollowups(now: Date = new Date()): Promise<{ checked: number; created: number }> {
  const window = proposalFollowupWindow(now);
  const links = await db.clientProposalLink.findMany({
    where: { firstOpenedAt: { gte: window.from, lte: window.to }, acceptedAt: null, revokedAt: null },
    select: { id: true, organizationId: true, vars: true, sentAt: true, sentById: true, firstOpenedAt: true, openCount: true },
    take: 200,
  });
  if (!links.length) return { checked: 0, created: 0 };
  const keys = links.map((link) => PROPOSAL_FOLLOWUP_KEY(link.id));
  const done = new Set(
    (await db.crmTask.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })).map((task) => task.dedupeKey),
  );
  let created = 0;
  for (const link of links) {
    if (done.has(PROPOSAL_FOLLOWUP_KEY(link.id)) || !link.firstOpenedAt) continue;
    const [newer, replied, paid] = await Promise.all([
      db.clientProposalLink.count({ where: { organizationId: link.organizationId, sentAt: { gt: link.sentAt } } }),
      db.crmInteraction.count({
        where: { direction: "in", filteredReason: null, occurredAt: { gt: link.firstOpenedAt }, contact: { organizationId: link.organizationId } },
      }),
      db.paymentOrder.count({ where: { organizationId: link.organizationId, status: "paid", paidAt: { gt: link.sentAt } } }),
    ]);
    const due = needsProposalFollowup(
      {
        firstOpenedAt: link.firstOpenedAt,
        acceptedAt: null,
        revokedAt: null,
        newerProposal: newer > 0,
        repliedAfterOpen: replied > 0,
        paidAfterSend: paid > 0,
      },
      now,
    );
    if (!due) continue;
    const vars = link.vars && typeof link.vars === "object" && !Array.isArray(link.vars) ? (link.vars as Record<string, unknown>) : {};
    const company =
      (typeof vars.companyName === "string" && vars.companyName.trim()) ||
      (await db.organization.findUnique({ where: { id: link.organizationId }, select: { name: true } }))?.name ||
      "клиент";
    const assignee = link.sentById ? await db.user.findFirst({ where: { id: link.sentById, isActive: true, archivedAt: null }, select: { id: true } }) : null;
    const task = await createCrmTask({
      kind: "proposal_followup",
      title: `Перезвонить по КП: ${company}`,
      note: [
        `Клиент открыл КП ${MSK_DATE.format(link.firstOpenedAt)} (открытий: ${link.openCount}) и ${PROPOSAL_FOLLOWUP_DAYS} дня не отвечает и не принял предложение.`,
        `КП от ${MSK_DATE.format(link.sentAt)}: ${proposalLinkUrl(link.id)}`,
      ].join("\n"),
      organizationId: link.organizationId,
      assigneeId: assignee?.id ?? null,
      dueAt: now,
      dedupeKey: PROPOSAL_FOLLOWUP_KEY(link.id),
    });
    if (!task) continue;
    created += 1;
    await notifyTaskAssignee(task).catch(() => 0);
  }
  if (created) console.info(`[kp-followup] tasks created=${created} of ${links.length}`);
  return { checked: links.length, created };
}
