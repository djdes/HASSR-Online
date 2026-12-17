import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { db } from "@/lib/db";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { isPositionJournalsAuto } from "@/lib/position-journals";

/**
 * Журналы должности в базе (2026-12-15, владелец: «Доступные журналы
 * настраиваются в должности»).
 *
 *   • `writePositionJournals` — сохранить набор должности; непустой набор
 *     сразу получают все её люди (строгий режим, ровно эти журналы).
 *     Пустой набор людей не трогает: окно должности его не сохраняет, а
 *     матрица «Журналы по должностям» и раньше людей не меняла.
 *   • `syncUserToPosition` — человек перешёл на другую должность: её
 *     журналы; у «авто»-должности (или без журналов) он идёт за должностью,
 *     как при найме (`staff-journal-bootstrap.ts`).
 *   • `applyPositionJournals` — «Автоматически выдавать доступ ко всем
 *     журналам» (2026-12-16): флаг должности вместе с её журналами.
 *   • `freezeLegacyPositionJournalModes` — перед правкой со стороны журнала
 *     старые должности получают явный флаг, чтобы новая строка не превратила
 *     «все журналы» в «только этот».
 *
 * Кэш ACL сбрасывает вызывающая сторона — после фиксации транзакции.
 */

export type PositionJournalsDb = Pick<
  typeof db,
  "jobPosition" | "journalTemplate" | "jobPositionJournalAccess" | "user" | "userJournalAccess"
>;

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

/**
 * Люди должности снова идут за ней: без личного списка журналов, кроме
 * конструктора чек-листов — это доступ человека, он остаётся за ним.
 */
async function followPosition(userIds: string[], client: PositionJournalsDb): Promise<void> {
  if (userIds.length === 0) return;
  await client.user.updateMany({ where: { id: { in: userIds } }, data: { journalAccessMigrated: false } });
  await client.userJournalAccess.deleteMany({ where: { userId: { in: userIds }, templateCode: { notIn: [CHECKLIST_CODE] } } });
}

async function positionPeople(organizationId: string, positionId: string, client: PositionJournalsDb): Promise<string[]> {
  const users = await client.user.findMany({
    where: { organizationId, jobPositionId: positionId, isRoot: false },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

/** Человек на новой должности: её журналы, а у «авто»-должности — идёт за ней. */
export async function syncUserToPosition(
  params: { organizationId: string; userId: string; positionId: string },
  client: PositionJournalsDb
): Promise<string[]> {
  const position = await client.jobPosition.findFirst({
    where: { id: params.positionId, organizationId: params.organizationId },
    select: { journalsAuto: true },
  });
  const codes = (await loadPositionJournalCodes(params.organizationId, client, params.positionId)).get(params.positionId) ?? [];
  if (codes.length > 0 && !isPositionJournalsAuto(position?.journalsAuto, codes.length)) {
    await grantExactJournals([params.userId], codes, client);
    return codes;
  }
  await followPosition([params.userId], client);
  return [];
}

export type PositionJournalsAction = { action: "auto" } | { action: "write"; codes: string[] } | { action: "keep" };

/**
 * Журналы должности вместе с флагом «Автоматически» (2026-12-16):
 *   • `auto` — флаг; строки должности остаются (по ним раздаются задачи),
 *     люди должности снова идут за ней и видят все журналы;
 *   • `write` — ровно эти журналы должности и её людям, флаг снят;
 *   • `keep` — флаг снят, остаются журналы, что уже есть у должности.
 * Возвращает людей, чей кэш ACL надо сбросить, и что теперь у должности.
 */
export async function applyPositionJournals(
  params: { organizationId: string; positionId: string; request: PositionJournalsAction },
  client: PositionJournalsDb
): Promise<{ ok: true; userIds: string[]; journalsAuto: boolean; journalCodes: string[] } | { ok: false; missing: string[] }> {
  const { organizationId, positionId, request } = params;
  if (request.action === "write") {
    const written = await writePositionJournals({ organizationId, positionId, codes: request.codes }, client);
    if (!written.ok) return written;
    await client.jobPosition.update({ where: { id: positionId }, data: { journalsAuto: false } });
    return { ok: true, userIds: written.userIds, journalsAuto: false, journalCodes: [...request.codes] };
  }
  const auto = request.action === "auto";
  await client.jobPosition.update({ where: { id: positionId }, data: { journalsAuto: auto } });
  const userIds = await positionPeople(organizationId, positionId, client);
  if (auto) await followPosition(userIds, client);
  const journalCodes = (await loadPositionJournalCodes(organizationId, client, positionId)).get(positionId) ?? [];
  return { ok: true, userIds, journalsAuto: auto, journalCodes };
}

/**
 * Сбросить кэш ACL всех людей организации (2026-12-17): после того как строки
 * должностей поменяли со стороны журнала (распределение, ответственные,
 * онбординг), люди видят новые журналы сразу, а не через минуту.
 */
export async function resetOrganizationJournalAcl(
  organizationId: string,
  client: Pick<typeof db, "user"> = db
): Promise<void> {
  const users = await client.user.findMany({ where: { organizationId }, select: { id: true } });
  for (const user of users) invalidateJournalAcl(user.id);
}

/**
 * Старые должности (флаг не задан) получают явный: без журналов — «авто»
 * (их люди видят все журналы), с журналами — свой список. Вызывать до того,
 * как строку должности добавят со стороны журнала (распределение,
 * ответственные, онбординг), — иначе «все журналы» молча стали бы «только
 * этот журнал».
 */
export async function freezeLegacyPositionJournalModes(
  organizationId: string,
  client: Pick<typeof db, "jobPosition" | "jobPositionJournalAccess"> = db
): Promise<void> {
  const legacy = await client.jobPosition.findMany({ where: { organizationId, journalsAuto: null }, select: { id: true } });
  if (legacy.length === 0) return;
  const codes = await loadPositionJournalCodes(organizationId, client);
  const withRows = legacy.filter((position) => codes.has(position.id)).map((position) => position.id);
  const empty = legacy.filter((position) => !codes.has(position.id)).map((position) => position.id);
  if (empty.length > 0) {
    await client.jobPosition.updateMany({ where: { id: { in: empty }, journalsAuto: null }, data: { journalsAuto: true } });
  }
  if (withRows.length > 0) {
    await client.jobPosition.updateMany({ where: { id: { in: withRows }, journalsAuto: null }, data: { journalsAuto: false } });
  }
}
