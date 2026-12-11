import { Prisma } from "@prisma/client";

import { createCrmTask, notifyTaskAssignee } from "@/lib/crm/tasks.server";
import { db } from "@/lib/db";
import { PRESENTATION_OWNER_EMAILS } from "@/lib/presentation-reset";

import {
  ACTIVATION_TASK_TITLES,
  ACTIVATION_WINDOW_DAYS,
  SEEDED_STAFF_EMAIL_DOMAIN,
  activationTaskKey,
  activationTaskNote,
  activationView,
  type ActivationView,
} from "./activation";

/**
 * Факты активации по организациям младше 14 дней (не демо, не платформа,
 * не кабинет показов):
 * вход, Telegram, первая запись журнала, сотрудники помимо руководителя (без
 * заселённых примеров). Используют «Здоровье клиентов» и крон CRM.
 */

export type ActivationRow = { id: string; name: string; createdAt: Date } & ActivationView;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ORGS = 300;

export async function loadActivation(now: Date = new Date()): Promise<ActivationRow[]> {
  const platformOrgId = process.env.PLATFORM_ORG_ID || "platform";
  const since = new Date(now.getTime() - ACTIVATION_WINDOW_DAYS * DAY_MS);
  const orgs = await db.organization.findMany({
    where: {
      createdAt: { gt: since },
      isDemo: false,
      id: { not: platformOrgId },
      // Кабинет показов после «Сбросить» снова «новый» — это не клиент.
      OR: [{ accountId: null }, { account: { owner: { email: { notIn: [...PRESENTATION_OWNER_EMAILS] } } } }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdAt: true },
    take: MAX_ORGS,
  });
  if (orgs.length === 0) return [];
  const ids = orgs.map((org) => org.id);
  const people = { organizationId: { in: ids }, isRoot: false };
  const [logins, telegram, documentEntries, entries, staff] = await Promise.all([
    db.user.groupBy({ by: ["organizationId"], where: { ...people, lastLoginAt: { not: null } }, _count: { _all: true } }),
    db.user.groupBy({ by: ["organizationId"], where: { ...people, telegramChatId: { not: null } }, _count: { _all: true } }),
    // Заготовки строк (`{_autoSeeded:true}`), которые документ заводит себе
    // сам при создании, и очищенные (`{}`) — не запись: её внёс человек.
    db.$queryRaw<Array<{ organizationId: string }>>`
      SELECT DISTINCT d."organizationId"
      FROM "JournalDocumentEntry" e
      JOIN "JournalDocument" d ON d."id" = e."documentId"
      WHERE d."organizationId" IN (${Prisma.join(ids)})
        AND (e."data" -> '_autoSeeded') IS NULL
        AND e."data" <> '{}'::jsonb
    `,
    db.journalEntry.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids } }, _count: { _all: true } }),
    db.user.groupBy({
      by: ["organizationId"],
      where: { ...people, archivedAt: null, NOT: { email: { endsWith: SEEDED_STAFF_EMAIL_DOMAIN } } },
      _count: { _all: true },
    }),
  ]);
  const has = (rows: Array<{ organizationId: string }>) => new Set(rows.map((row) => row.organizationId));
  const signedIn = has(logins);
  const withTelegram = has(telegram);
  const withRecords = new Set([...has(documentEntries), ...has(entries)]);
  const staffCount = new Map(staff.map((row) => [row.organizationId, row._count._all]));
  return orgs.map((org) => ({
    ...org,
    ...activationView(
      {
        createdAt: org.createdAt,
        signedIn: signedIn.has(org.id),
        telegram: withTelegram.has(org.id),
        firstRecord: withRecords.has(org.id),
        staff: (staffCount.get(org.id) ?? 0) > 1,
      },
      now,
    ),
  }));
}

/**
 * Крон CRM: застрявший шаг → задача менеджеру клиента (нет — общая, её
 * разбирает РОП). Одна задача на шаг организации (`dedupeKey`).
 */
export async function runActivationTasks(now: Date = new Date()): Promise<{ stuck: number; created: number }> {
  const rows = (await loadActivation(now)).filter((row) => row.stuck.length > 0);
  if (rows.length === 0) return { stuck: 0, created: 0 };
  const keys = rows.flatMap((row) => row.stuck.map((step) => activationTaskKey(row.id, step)));
  const existing = new Set(
    (await db.crmTask.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })).map((task) => task.dedupeKey),
  );
  const orgManagers = await db.organization.findMany({
    where: { id: { in: rows.map((row) => row.id) }, accountManagerId: { not: null } },
    select: { id: true, accountManagerId: true },
  });
  const activeManagers = new Set(
    (
      await db.user.findMany({
        where: { id: { in: orgManagers.map((org) => org.accountManagerId as string) }, isActive: true, archivedAt: null },
        select: { id: true },
      })
    ).map((user) => user.id),
  );
  const managers = new Map(
    orgManagers.map((org) => [org.id, org.accountManagerId && activeManagers.has(org.accountManagerId) ? org.accountManagerId : null]),
  );
  let created = 0;
  for (const row of rows) {
    for (const step of row.stuck) {
      const key = activationTaskKey(row.id, step);
      if (existing.has(key)) continue;
      const task = await createCrmTask({
        kind: "activation",
        title: `${ACTIVATION_TASK_TITLES[step] ?? "Клиент не начал работу"}: ${row.name}`,
        note: activationTaskNote(step, row),
        organizationId: row.id,
        assigneeId: managers.get(row.id) ?? null,
        dueAt: now,
        dedupeKey: key,
      });
      if (!task) continue;
      created += 1;
      await notifyTaskAssignee(task).catch((error) => {
        console.error("[activation] notify failed", error instanceof Error ? error.message : "unknown");
      });
    }
  }
  if (created) console.info(`[activation] stuck=${rows.length} tasks=${created}`);
  return { stuck: rows.length, created };
}
