import type { Session } from "next-auth";
import { db } from "@/lib/db";
import { checkPlanFeature, hasPlanFeature, limitResponse } from "@/lib/billing.server";
import { requireChecklistAccess } from "@/lib/custom-checklists.server";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { listOrganizationBuildings, listPersonBuildings, loadBuildingContext } from "@/lib/active-building";
import { visibleObjectBuildingIds } from "@/lib/point-objects.server";
import { buildingInScope } from "@/lib/point-scope";
import { hasCapability } from "@/lib/permission-presets";
import { allChecklistQuestions, checklistDefinitionSchema } from "@/lib/custom-checklists";
import {
  OWN_JOURNAL_KIND,
  ownJournalFillAllowed,
  ownJournalInArea,
  ownJournalWithinArea,
  parseOwnJournalSheet,
  planOwnJournalPoints,
  planOwnJournalPositions,
  type OwnJournalForm,
  type OwnJournalPointsPlan,
  type OwnJournalSheet,
  type OwnJournalViewer,
} from "@/lib/own-journals";
import { canCorrectRecord } from "@/lib/own-journal-inline";
import { scheduleSummary, type ScheduleWords } from "@/lib/own-journal-schedule";
import { monthQueryRange } from "@/lib/own-journal-sheet";

/**
 * «Свои журналы» на сервере (2026-12-07): доступ, тариф и загрузка журнала.
 *
 * Права: собирать и менять — `journals.manage`; читать и заполнять — доступ к
 * журналу чек-листов (`custom_checklists`), потому что запись идёт через
 * маршруты проверок. Тариф: возможность `ownJournals` (от «Стандарта»); без неё
 * готовые журналы читаются и печатаются, а запись и правка — 402.
 */
export const OWN_JOURNAL_NOT_FOUND = "Журнал не найден";

type Operation = "read" | "write" | "manage";

export async function requireOwnJournalAccess(operation: Operation = "read", feature?: { source: string }) {
  const auth = await requireChecklistAccess(operation);
  if (!auth.ok) return auth;
  if (feature) {
    const locked = await orgLockedResponse(auth.organizationId);
    if (locked) return { ok: false as const, response: locked };
    const guard = await checkPlanFeature(auth.organizationId, "ownJournals", feature.source);
    if (!guard.ok) return { ok: false as const, response: limitResponse(guard) };
  }
  return auth;
}

/** Открыта ли возможность организации (страницы показывают замок, а не падают). */
export function ownJournalsUnlocked(organizationId: string): Promise<boolean> {
  return hasPlanFeature(organizationId, "ownJournals");
}

export type OwnJournalRow = {
  id: string;
  title: string;
  definition: unknown;
  sheet: OwnJournalSheet;
  version: number;
  updatedAt: Date;
};

const SELECT = { id: true, title: true, definition: true, sheet: true, version: true, updatedAt: true } as const;

/** Журнал организации без оглядки на область: чужой, архивный и чек-лист — null. */
export async function loadOwnJournalInOrganization(organizationId: string, id: string): Promise<OwnJournalRow | null> {
  const row = await db.checklistTemplate.findFirst({
    where: { id, organizationId, kind: OWN_JOURNAL_KIND, archived: false },
    select: SELECT,
  });
  return row ? { ...row, sheet: parseOwnJournalSheet(row.sheet) } : null;
}

/**
 * Кто открывает журналы: ведущий журналы или сотрудник со своей должностью.
 * Должность читается из базы — в сессии её нет, а сменить её могут в любой момент.
 */
export async function ownJournalViewer(session: Session): Promise<OwnJournalViewer> {
  if (hasCapability(session.user, "journals.manage")) return { manager: true, positionId: null };
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { jobPositionId: true } });
  return { manager: false, positionId: user?.jobPositionId ?? null };
}

/** Пускает ли «Кто заполняет» этого человека; должность читается, только когда она решает. */
export async function ownJournalFillOpenTo(session: Session, sheet: OwnJournalSheet): Promise<boolean> {
  return fillAllowed(session, sheet);
}

async function fillAllowed(session: Session, sheet: OwnJournalSheet): Promise<boolean> {
  if (sheet.positionIds.length === 0) return true;
  return ownJournalFillAllowed(sheet, await ownJournalViewer(session));
}

/**
 * Журнал в области человека: журнал чужой точки и журнал, который по «Кто
 * заполняет» ведут другие должности, — null, как будто его нет.
 */
export async function loadOwnJournal(session: Session, organizationId: string, id: string): Promise<OwnJournalRow | null> {
  const row = await loadOwnJournalInOrganization(organizationId, id);
  if (!row || !ownJournalInArea(row.sheet, await visibleObjectBuildingIds(session))) return null;
  return (await fillAllowed(session, row.sheet)) ? row : null;
}

/** Может ли человек вести журнал с таким листом: его точка и его должность. */
export async function ownJournalOpenTo(session: Session, sheet: OwnJournalSheet): Promise<boolean> {
  return ownJournalInArea(sheet, await visibleObjectBuildingIds(session)) && (await fillAllowed(session, sheet));
}

export type OwnJournalPosition = { id: string; name: string };

/** Должности организации для «Кто заполняет», в порядке справочника. */
export async function ownJournalPositionChoices(organizationId: string): Promise<OwnJournalPosition[]> {
  return db.jobPosition.findMany({
    where: { organizationId },
    orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
}

/** Должности журнала при сохранении: пропавшие из справочника отбрасываются. */
export async function resolveOwnJournalPositions(organizationId: string, requested: readonly string[]): Promise<string[]> {
  if (requested.length === 0) return [];
  const positions = await ownJournalPositionChoices(organizationId);
  return planOwnJournalPositions(
    requested,
    positions.map((position) => position.id),
  );
}

/**
 * Кого из сотрудников организации «Кто заполняет» не пускает к журналу — для
 * напоминаний по расписанию, где сессии нет. Ведущих журналы настройка не касается.
 */
export async function ownJournalExcludedUserIds(organizationId: string, positionIds: readonly string[]): Promise<Set<string>> {
  if (positionIds.length === 0) return new Set();
  const [organization, users] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { presetCapabilitiesJson: true } }),
    db.user.findMany({
      where: { organizationId, OR: [{ jobPositionId: null }, { jobPositionId: { notIn: [...positionIds] } }] },
      select: { id: true, role: true, isRoot: true, permissionPreset: true },
    }),
  ]);
  const raw = organization?.presetCapabilitiesJson;
  const orgPresetOverrides = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string[]>) : null;
  return new Set(users.filter((user) => !hasCapability({ ...user, orgPresetOverrides }, "journals.manage")).map((user) => user.id));
}

export type OwnJournalSummary = {
  id: string;
  title: string;
  form: OwnJournalSheet["form"];
  frequency: string;
  buildingIds: string[];
  criteria: number;
  updatedAt: string;
  records: number;
  lastRecordAt: string | null;
};

/** Журналы организации в области человека, по названию. */
export async function listOwnJournals(session: Session, organizationId: string): Promise<OwnJournalSummary[]> {
  const [rows, points] = await Promise.all([
    db.checklistTemplate.findMany({
      where: { organizationId, kind: OWN_JOURNAL_KIND, archived: false },
      select: SELECT,
      orderBy: { title: "asc" },
      take: 300,
    }),
    visibleObjectBuildingIds(session),
  ]);
  const inArea = rows.map((row) => ({ ...row, sheet: parseOwnJournalSheet(row.sheet) })).filter((row) => ownJournalInArea(row.sheet, points));
  // «Кто заполняет»: должность человека читается, только если хоть один журнал её спрашивает.
  const viewer = inArea.some((row) => row.sheet.positionIds.length > 0) ? await ownJournalViewer(session) : null;
  const visible = viewer ? inArea.filter((row) => ownJournalFillAllowed(row.sheet, viewer)) : inArea;
  if (visible.length === 0) return [];
  const stats = await db.checklistInspection.groupBy({
    by: ["templateId"],
    where: { organizationId, templateId: { in: visible.map((row) => row.id) }, status: "completed" },
    _count: { _all: true },
    _max: { completedAt: true },
  });
  const byId = new Map(stats.map((item) => [item.templateId, item]));
  return visible.map((row) => {
    const definition = checklistDefinitionSchema.safeParse(row.definition);
    const criteria = definition.success ? allChecklistQuestions(definition.data).filter((question) => question.active && question.type !== "info").length : 0;
    const stat = byId.get(row.id);
    return {
      id: row.id,
      title: row.title,
      form: row.sheet.form,
      frequency: row.sheet.frequency,
      buildingIds: row.sheet.buildingIds,
      criteria,
      updatedAt: row.updatedAt.toISOString(),
      records: stat?._count._all ?? 0,
      lastRecordAt: stat?._max.completedAt?.toISOString() ?? null,
    };
  });
}

export type OwnJournalPoint = { id: string; name: string };

/**
 * Точки, которые человек может назначить журналу: с делением журналов по точкам —
 * его точки в пределах руководителя точки; без деления — пусто (журнал один на
 * организацию).
 */
export async function ownJournalPointChoices(session: Session): Promise<OwnJournalPoint[]> {
  const context = await loadBuildingContext(session);
  if (!context.enabled) return [];
  const buildings = await listPersonBuildings(session);
  return buildings.filter((building) => buildingInScope(session.user, building.id)).map((building) => ({ id: building.id, name: building.name }));
}

/**
 * Точки нового или изменённого журнала. Пустой запрос — «на всех моих точках».
 * Человек меняет только свои точки: те, что журнал уже вёл вне его области,
 * остаются как были, чужая точка в запросе — отказ. Ответ `[]` — на всех точках.
 */
export async function resolveOwnJournalPoints(
  session: Session,
  organizationId: string,
  requested: readonly string[],
  previous: readonly string[] | null = null,
): Promise<OwnJournalPointsPlan> {
  const context = await loadBuildingContext(session);
  if (!context.enabled) return { ok: true, buildingIds: [] };
  const [all, mine] = await Promise.all([listOrganizationBuildings(organizationId), ownJournalPointChoices(session)]);
  return planOwnJournalPoints(
    all.map((building) => building.id),
    mine.map((building) => building.id),
    requested,
    previous,
  );
}

/**
 * Журнал целиком на точках человека: только такой он убирает в архив и возвращает
 * из него. Без деления журналов по точкам — любой журнал организации.
 */
export async function ownJournalWhollyMine(session: Session, organizationId: string, sheets: readonly OwnJournalSheet[]): Promise<boolean[]> {
  const context = await loadBuildingContext(session);
  if (!context.enabled) return sheets.map(() => true);
  const [all, mine] = await Promise.all([listOrganizationBuildings(organizationId), ownJournalPointChoices(session)]);
  const allIds = all.map((building) => building.id);
  const mineIds = mine.map((building) => building.id);
  return sheets.map((sheet) => ownJournalWithinArea(sheet, allIds, mineIds));
}

export type OwnJournalArchived = { id: string; title: string; form: OwnJournalForm; records: number };

/** Архив: журналы, которые человек может вернуть (в его области и целиком на его точках). */
export async function listArchivedOwnJournals(session: Session, organizationId: string): Promise<OwnJournalArchived[]> {
  const [rows, points] = await Promise.all([
    db.checklistTemplate.findMany({
      where: { organizationId, kind: OWN_JOURNAL_KIND, archived: true },
      select: { id: true, title: true, sheet: true },
      orderBy: { updatedAt: "desc" },
      take: 300,
    }),
    visibleObjectBuildingIds(session),
  ]);
  const inArea = rows.map((row) => ({ ...row, sheet: parseOwnJournalSheet(row.sheet) })).filter((row) => ownJournalInArea(row.sheet, points));
  if (inArea.length === 0) return [];
  const mine = await ownJournalWhollyMine(
    session,
    organizationId,
    inArea.map((row) => row.sheet),
  );
  const visible = inArea.filter((_, index) => mine[index]);
  if (visible.length === 0) return [];
  const stats = await db.checklistInspection.groupBy({
    by: ["templateId"],
    where: { organizationId, templateId: { in: visible.map((row) => row.id) }, status: "completed" },
    _count: { _all: true },
  });
  const records = new Map(stats.map((item) => [item.templateId, item._count._all]));
  return visible.map((row) => ({ id: row.id, title: row.title, form: row.sheet.form, records: records.get(row.id) ?? 0 }));
}

/** Журнал из архива, который человек может вернуть; иначе null, как будто его нет. */
export async function loadArchivedOwnJournal(session: Session, organizationId: string, id: string): Promise<{ id: string; title: string } | null> {
  const row = await db.checklistTemplate.findFirst({
    where: { id, organizationId, kind: OWN_JOURNAL_KIND, archived: true },
    select: { id: true, title: true, sheet: true },
  });
  if (!row) return null;
  const sheet = parseOwnJournalSheet(row.sheet);
  if (!ownJournalInArea(sheet, await visibleObjectBuildingIds(session))) return null;
  const [mine] = await ownJournalWhollyMine(session, organizationId, [sheet]);
  return mine ? { id: row.id, title: row.title } : null;
}

/**
 * Завершённые записи журнала вокруг месяца (с запасом в сутки: месяц режется по
 * часам организации — `recordsOfMonth`). С полями автора — для области человека.
 */
export async function loadOwnJournalMonthRecords(organizationId: string, journalId: string, monthKey: string) {
  const range = monthQueryRange(monthKey);
  if (!range) return [];
  const found = await db.checklistInspection.findMany({
    where: { organizationId, templateId: journalId, status: "completed", completedAt: { gte: range.from, lt: range.to } },
    select: {
      id: true,
      completedAt: true,
      completedByName: true,
      snapshot: true,
      answers: true,
      evidence: true,
      result: true,
      createdById: true,
      assignmentId: true,
      editedAt: true,
      editedByName: true,
    },
    orderBy: { completedAt: "asc" },
    take: 2000,
  });
  return found.flatMap((record) =>
    record.completedAt
      ? [
          {
            ...record,
            completedAt: record.completedAt.toISOString(),
            completedByName: record.completedByName ?? "",
            editedAt: record.editedAt?.toISOString() ?? null,
          },
        ]
      : [],
  );
}

/**
 * «Периодичность контроля» листа, когда рядом нет человека с его областью
 * (файл для проверяющего): своя подпись журнала, без неё — действующие
 * расписания журнала словами.
 */
export async function ownJournalFrequencyText(
  organizationId: string,
  journal: { id: string; sheet: Pick<OwnJournalSheet, "frequency"> },
  words: ScheduleWords,
): Promise<string> {
  if (journal.sheet.frequency) return journal.sheet.frequency;
  const rows = await db.checklistAssignment.findMany({
    where: { organizationId, templateId: journal.id, active: true },
    select: { frequency: true, weekday: true, monthDay: true, dueTime: true, active: true },
    orderBy: { createdAt: "asc" },
  });
  return scheduleSummary(rows, words);
}

/** Часовой пояс организации: «в день записи» считается по её часам. */
export async function ownJournalTimeZone(organizationId: string): Promise<string> {
  const organization = await db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  return organization?.timezone || "Europe/Moscow";
}

/**
 * Может ли человек исправить эту сохранённую запись своего журнала (2026-12-08):
 * запись завершена, журнал живой, возможность тарифа открыта, а человек —
 * тот, кто ведёт журналы, или автор в день записи. Чек-листы и черновики — нет.
 */
export async function ownJournalRecordCorrectable(input: {
  organizationId: string;
  userId: string;
  canManage: boolean;
  record: { templateId: string; status: string; completedAt: Date | null; completedById: string | null; createdById: string };
  now?: Date;
}): Promise<boolean> {
  const { record } = input;
  if (record.status !== "completed" || !record.completedAt) return false;
  const [template, unlocked, timeZone] = await Promise.all([
    db.checklistTemplate.findFirst({ where: { id: record.templateId, organizationId: input.organizationId, archived: false }, select: { kind: true } }),
    ownJournalsUnlocked(input.organizationId),
    ownJournalTimeZone(input.organizationId),
  ]);
  if (template?.kind !== OWN_JOURNAL_KIND || !unlocked) return false;
  return canCorrectRecord({
    manager: input.canManage,
    userId: input.userId,
    authorId: record.completedById ?? record.createdById,
    completedAt: record.completedAt,
    now: input.now ?? new Date(),
    timeZone,
  });
}
