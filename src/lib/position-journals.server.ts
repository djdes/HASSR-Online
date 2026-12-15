import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { db } from "@/lib/db";

/**
 * Журналы должности в базе (2026-12-15, владелец: «Доступные журналы
 * настраиваются в должности»).
 *
 *   • `writePositionJournals` — сохранить набор должности; непустой набор
 *     сразу получают все её люди (строгий режим, ровно эти журналы).
 *     Пустой набор людей не трогает: окно должности его не сохраняет, а
 *     матрица «Журналы по должностям» и раньше людей не меняла.
 *   • `syncUserToPosition` — человек перешёл на другую должность: её
 *     журналы; у должности без журналов — снова «видит все журналы», как
 *     при найме (`staff-journal-bootstrap.ts`).
 *
 * Кэш ACL сбрасывает вызывающая сторона — после фиксации транзакции.
 */

export type PositionJournalsDb = Pick<typeof db, "journalTemplate" | "jobPositionJournalAccess" | "user" | "userJournalAccess">;

/** Коды журналов по должностям организации: positionId → коды. */
export async function loadPositionJournalCodes(
  organizationId: string,
  client: Pick<typeof db, "jobPositionJournalAccess"> = db,
  /** Только эта должность; без него — все должности организации. */
  positionId?: string
): Promise<Map<string, string[]>> {
  const rows = await client.jobPositionJournalAccess.findMany({
    where: { organizationId, ...(positionId ? { jobPositionId: positionId } : {}) },
    select: { jobPositionId: true, template: { select: { code: true } } },
  });
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const code = row.template?.code;
    if (!code) continue;
    const codes = map.get(row.jobPositionId);
    if (codes) {
      if (!codes.includes(code)) codes.push(code);
    } else {
      map.set(row.jobPositionId, [code]);
    }
  }
  return map;
}

/**
 * Ровно эти журналы людям: строгий режим, лишние строки — прочь, нужные —
 * с чтением и записью (право закрывать журнал, если было, остаётся).
 *
 * Конструктор чек-листов — доступ человека, а не должности (у должности его
 * нет): выданный остаётся как есть, а кто до этого видел все журналы,
 * сохраняет его полностью — иначе перестал бы проходить свои чек-листы.
 */
async function grantExactJournals(userIds: string[], codes: string[], client: PositionJournalsDb): Promise<void> {
  if (userIds.length === 0 || codes.length === 0) return;
  const sawAll = (
    await client.user.findMany({ where: { id: { in: userIds }, journalAccessMigrated: false }, select: { id: true } })
  ).map((user) => user.id);
  await client.user.updateMany({ where: { id: { in: userIds } }, data: { journalAccessMigrated: true } });
  await client.userJournalAccess.deleteMany({
    where: { userId: { in: userIds }, templateCode: { notIn: [...codes, CHECKLIST_CODE] } },
  });
  await client.userJournalAccess.updateMany({
    where: { userId: { in: userIds }, templateCode: { in: codes } },
    data: { canRead: true, canWrite: true },
  });
  if (sawAll.length > 0) {
    await client.userJournalAccess.updateMany({
      where: { userId: { in: sawAll }, templateCode: CHECKLIST_CODE },
      data: { canRead: true, canWrite: true, canFinalize: true },
    });
  }
  await client.userJournalAccess.createMany({
    data: [
      ...userIds.flatMap((userId) =>
        codes.map((templateCode) => ({ userId, templateCode, canRead: true, canWrite: true, canFinalize: false }))
      ),
      ...sawAll.map((userId) => ({ userId, templateCode: CHECKLIST_CODE, canRead: true, canWrite: true, canFinalize: true })),
    ],
    skipDuplicates: true,
  });
}

/**
 * Сохранить журналы должности. Возвращает людей, которым поменяли доступ
 * (их кэш ACL надо сбросить), или незнакомые коды — тогда ничего не пишем.
 */
export async function writePositionJournals(
  params: { organizationId: string; positionId: string; codes: string[] },
  client: PositionJournalsDb
): Promise<{ ok: true; userIds: string[] } | { ok: false; missing: string[] }> {
  const { organizationId, positionId, codes } = params;
  const templates = codes.length
    ? await client.journalTemplate.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })
    : [];
  const found = new Set(templates.map((template) => template.code));
  const missing = codes.filter((code) => !found.has(code));
  if (missing.length > 0) return { ok: false, missing };

  await client.jobPositionJournalAccess.deleteMany({ where: { organizationId, jobPositionId: positionId } });
  if (templates.length > 0) {
    await client.jobPositionJournalAccess.createMany({
      data: templates.map((template) => ({ organizationId, jobPositionId: positionId, templateId: template.id })),
      skipDuplicates: true,
    });
  }
  if (codes.length === 0) return { ok: true, userIds: [] };

  const users = await client.user.findMany({
    where: { organizationId, jobPositionId: positionId, isRoot: false },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  await grantExactJournals(userIds, codes, client);
  return { ok: true, userIds };
}

/** Человек на новой должности: её журналы (или «видит все», если их нет). */
export async function syncUserToPosition(
  params: { organizationId: string; userId: string; positionId: string },
  client: PositionJournalsDb
): Promise<string[]> {
  const codes = (await loadPositionJournalCodes(params.organizationId, client, params.positionId)).get(params.positionId) ?? [];
  if (codes.length > 0) {
    await grantExactJournals([params.userId], codes, client);
  } else {
    await client.user.update({ where: { id: params.userId }, data: { journalAccessMigrated: false } });
    // Конструктор чек-листов — доступ человека, он остаётся за ним.
    await client.userJournalAccess.deleteMany({
      where: { userId: params.userId, templateCode: { notIn: [CHECKLIST_CODE] } },
    });
  }
  return codes;
}
