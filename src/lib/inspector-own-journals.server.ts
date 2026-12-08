import { db } from "@/lib/db";
import { checklistInspectionsAtPoints } from "@/lib/custom-checklists.server";
import type { InspectorAccess } from "@/lib/inspector-access";
import { inspectorOwnJournalRows, recordInPeriod, type InspectorOwnJournalRow } from "@/lib/inspector-own-journals";
import { OWN_JOURNAL_KIND, ownJournalForInspector, parseOwnJournalSheet } from "@/lib/own-journals";
import { loadOwnJournalInOrganization, type OwnJournalRow } from "@/lib/own-journals.server";

/**
 * Свои журналы на портале проверяющего — работа с базой (2026-12-08). Журнал
 * показывается, пока он не в архиве, не скрыт настройкой «Показывать
 * проверяющим» и ведётся на точке ссылки. Записи — завершённые, за период, у
 * ссылки на точку — только её (по назначению или по точкам автора).
 */

/** Больше записей за период не перебираем: опись считает, а не показывает. */
const SCAN_LIMIT = 5000;
const DAY = 24 * 60 * 60 * 1000;

/** Границы запроса с запасом в сутки: период режется по дню организации (`recordInPeriod`). */
function paddedBounds(from: string, to: string): { gte: Date; lte: Date } {
  return { gte: new Date(new Date(`${from}T00:00:00.000Z`).getTime() - DAY), lte: new Date(new Date(`${to}T23:59:59.999Z`).getTime() + DAY) };
}

function pointsOf(access: InspectorAccess): string[] | null {
  return access.token.buildingId ? [access.token.buildingId] : null;
}

/** Строки описи «Свои журналы организации» за период. */
export async function loadInspectorOwnJournals(access: InspectorAccess, from: string, to: string): Promise<InspectorOwnJournalRow[]> {
  const organizationId = access.token.organizationId;
  const templates = await db.checklistTemplate.findMany({
    where: { organizationId, kind: OWN_JOURNAL_KIND, archived: false },
    select: { id: true, title: true, sheet: true },
    take: 300,
  });
  const journals = templates
    .map((template) => ({ id: template.id, title: template.title, sheet: parseOwnJournalSheet(template.sheet) }))
    .filter((journal) => ownJournalForInspector(journal.sheet, access.token.buildingId));
  if (journals.length === 0) return [];
  const found = await db.checklistInspection.findMany({
    where: { organizationId, templateId: { in: journals.map((journal) => journal.id) }, status: "completed", completedAt: paddedBounds(from, to) },
    select: { templateId: true, completedAt: true, createdById: true, assignmentId: true },
    orderBy: { completedAt: "desc" },
    take: SCAN_LIMIT,
  });
  const visible = await checklistInspectionsAtPoints(organizationId, found, pointsOf(access));
  return inspectorOwnJournalRows({
    journals,
    records: visible.flatMap((record) => (record.completedAt ? [{ templateId: record.templateId, completedAt: record.completedAt }] : [])),
    pointId: access.token.buildingId,
    from,
    to,
    timeZone: access.org.timezone || "Europe/Moscow",
  });
}

/** Журнал для проверяющего; скрытый, архивный, чужой и журнал другой точки — null. */
export async function loadInspectorOwnJournal(access: InspectorAccess, id: string): Promise<OwnJournalRow | null> {
  const journal = await loadOwnJournalInOrganization(access.token.organizationId, id);
  return journal && ownJournalForInspector(journal.sheet, access.token.buildingId) ? journal : null;
}

/** Записи журнала за период проверяющего, по времени; у ссылки на точку — только её. */
export async function loadInspectorOwnJournalRecords(access: InspectorAccess, journalId: string, from: string, to: string) {
  const organizationId = access.token.organizationId;
  const timeZone = access.org.timezone || "Europe/Moscow";
  const found = await db.checklistInspection.findMany({
    where: { organizationId, templateId: journalId, status: "completed", completedAt: paddedBounds(from, to) },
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
    take: SCAN_LIMIT,
  });
  const visible = await checklistInspectionsAtPoints(organizationId, found, pointsOf(access));
  return visible.flatMap((record) =>
    record.completedAt && recordInPeriod(record.completedAt, from, to, timeZone)
      ? [
          {
            id: record.id,
            completedAt: record.completedAt.toISOString(),
            completedByName: record.completedByName ?? "",
            snapshot: record.snapshot,
            answers: record.answers,
            evidence: record.evidence,
            result: record.result,
            editedAt: record.editedAt?.toISOString() ?? null,
            editedByName: record.editedByName,
          },
        ]
      : [],
  );
}
