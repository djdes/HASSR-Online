import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canWriteJournal, hasJournalAccess } from "@/lib/journal-acl";
import { hasCapability } from "@/lib/permission-presets";
import { CHECKLIST_CODE, checklistDefinitionSchema, type ChecklistDefinition } from "@/lib/custom-checklists";
import { checklistInspectionsInArea } from "@/lib/custom-checklists.server";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import { loadOwnJournal, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { scheduleSummary } from "@/lib/own-journal-schedule";
import { loadJournalSchedule } from "@/lib/own-journal-schedule.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import {
  OWN_JOURNAL_COMPACT_LABELS,
  monthKeyOf,
  monthQueryRange,
  ownJournalColumnGroups,
  ownJournalDayGrid,
  ownJournalHasNotes,
  ownJournalHasScore,
  ownJournalRecordRow,
  parseMonthKey,
  recordsOfMonth,
  type OwnJournalLabels,
} from "@/lib/own-journal-sheet";
import { PageHeader } from "@/components/ui/page-header";
import { OwnJournalPageClient } from "@/components/own-journals/own-journal-page-client";

export const dynamic = "force-dynamic";

const EMPTY: ChecklistDefinition = { description: "", sections: [] };

/**
 * Свой журнал на листе А4 за месяц (`?month=ГГГГ-ММ`, по умолчанию текущий в
 * часовом поясе организации). Записи — завершённые проверки журнала в области
 * человека; клетки считаются по снимку структуры самой записи.
 */
export default async function OwnJournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string | string[]; fill?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const session = await requireAuth();
  if (!(await hasJournalAccess(session.user, CHECKLIST_CODE))) forbidden();
  const organizationId = getActiveOrgId(session);
  const journal = await loadOwnJournal(session, organizationId, id);
  if (!journal) notFound();

  const now = new Date();
  const [organization, unlocked, canFill, t, tSheet, schedule, words] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, journalShortName: true, legalProfileJson: true, timezone: true },
    }),
    ownJournalsUnlocked(organizationId),
    canWriteJournal(session.user, CHECKLIST_CODE),
    getTranslations("ownJournals.page"),
    getTranslations("ownJournals.sheet.answers"),
    loadJournalSchedule(session, organizationId, journal, now),
    scheduleWords(),
  ]);
  // Периодичность на листе: своя подпись журнала, без неё — расписание словами.
  const frequency = journal.sheet.frequency || scheduleSummary(schedule.rows, words);
  const timeZone = organization?.timezone || "Europe/Moscow";
  const currentMonthKey = monthKeyOf(now, timeZone);
  const asked = typeof query.month === "string" ? query.month : "";
  // Будущий месяц листать незачем — показываем текущий.
  const monthKey = parseMonthKey(asked) && asked <= currentMonthKey ? asked : currentMonthKey;
  const range = monthQueryRange(monthKey);

  const found = range
    ? await db.checklistInspection.findMany({
        where: { organizationId, templateId: journal.id, status: "completed", completedAt: { gte: range.from, lt: range.to } },
        select: { id: true, completedAt: true, completedByName: true, snapshot: true, answers: true, evidence: true, result: true, createdById: true, assignmentId: true },
        orderBy: { completedAt: "asc" },
        take: 2000,
      })
    : [];
  const visible = await checklistInspectionsInArea(session, organizationId, found);
  const records = recordsOfMonth(
    visible.flatMap((record) =>
      record.completedAt
        ? [{ id: record.id, completedAt: record.completedAt.toISOString(), completedByName: record.completedByName ?? "", snapshot: record.snapshot, answers: record.answers, evidence: record.evidence, result: record.result }]
        : [],
    ),
    monthKey,
    timeZone,
  );

  const parsed = checklistDefinitionSchema.safeParse(journal.definition);
  const definition = parsed.success ? parsed.data : EMPTY;
  const groups = ownJournalColumnGroups(definition);
  const columns = groups.flatMap((group) => group.columns);
  const labels: OwnJournalLabels = {
    yes: tSheet("yes"),
    no: tSheet("no"),
    na: tSheet("na"),
    checked: tSheet("checked"),
    unchecked: tSheet("unchecked"),
    signed: tSheet("signed"),
    photos: (count) => tSheet("photos", { count: String(count) }),
  };
  const rows = records.map((record) => ownJournalRecordRow(columns, record, labels));
  const compact = records.map((record) => ownJournalRecordRow(columns, record, { ...OWN_JOURNAL_COMPACT_LABELS, na: tSheet("naShort") }, true));

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader eyebrow={t("eyebrow")} title={journal.title} description={frequency ? t("frequency", { text: frequency }) : undefined} />
      </div>
      <OwnJournalPageClient
        journal={{
          id: journal.id,
          title: journal.title,
          frequency,
          form: journal.sheet.form,
          groups,
          rows,
          grid: ownJournalDayGrid(columns, compact, monthKey, timeZone),
          hasScore: ownJournalHasScore(definition),
          hasNotes: ownJournalHasNotes(definition),
          monthKey,
          currentMonthKey,
          recordsInMonth: records.length,
        }}
        orgName={resolveOrgJournalName(organization)}
        timeZone={timeZone}
        canFill={canFill}
        canManage={hasCapability(session.user, "journals.manage")}
        unlocked={unlocked}
        openFill={query.fill === "1"}
        schedule={{
          rows: schedule.rows.map((row) => ({
            id: row.id,
            targetKind: row.targetKind,
            targetId: row.targetId,
            targetName: row.targetName,
            recipients: row.recipients.length,
            frequency: row.frequency,
            onceDate: row.onceDate,
            weekday: row.weekday,
            monthDay: row.monthDay,
            dueTime: row.dueTime,
            verifierUserId: row.verifierUserId,
            verifierName: row.verifierName,
            remindTelegram: row.remindTelegram,
            active: row.active,
            status: row.state.status,
            nextDayKey: row.state.nextDayKey,
          })),
          today: schedule.today,
          form: schedule.form,
          clock: schedule.clock,
          canSchedule: hasCapability(session.user, "admin.full"),
        }}
      />
    </div>
  );
}
