import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canWriteJournal, hasJournalAccess } from "@/lib/journal-acl";
import { hasCapability } from "@/lib/permission-presets";
import { CHECKLIST_CODE, checklistDefinitionSchema, type ChecklistDefinition } from "@/lib/custom-checklists";
import { checklistInspectionsInArea } from "@/lib/custom-checklists.server";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import { canCorrectRecord, repeatAnswers } from "@/lib/own-journal-inline";
import { ownJournalScoring } from "@/lib/own-journals";
import { loadOwnJournal, ownJournalPositionChoices, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { scheduleSummary } from "@/lib/own-journal-schedule";
import { loadJournalSchedule } from "@/lib/own-journal-schedule.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import {
  OWN_JOURNAL_COMPACT_LABELS,
  localMoment,
  monthKeyOf,
  monthQueryRange,
  ownJournalColumnGroups,
  ownJournalDayGrid,
  ownJournalHasNotes,
  ownJournalRecordRow,
  ownJournalShowsScore,
  parseMonthKey,
  recordsOfMonth,
  type OwnJournalLabels,
} from "@/lib/own-journal-sheet";
import { PageHeader } from "@/components/ui/page-header";
import { OwnJournalPageClient } from "@/components/own-journals/own-journal-page-client";
import { canAdministerOrganization } from "@/lib/role-access";

export const dynamic = "force-dynamic";

const EMPTY: ChecklistDefinition = { description: "", sections: [] };

/**
 * Свой журнал на листе А4 за месяц (`?month=ГГГГ-ММ`, по умолчанию текущий в
 * часовом поясе организации). Записи — завершённые проверки журнала в области
 * человека; клетки считаются по снимку структуры самой записи.
 *
 * На текущем месяце тот, кто может заполнять, пишет новую запись прямо на листе
 * (2026-12-08): страница отдаёт структуру для строки ввода, ответы прошлой
 * записи для «как в прошлый раз» и список записей, которые человек может исправить.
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
        select: {
          id: true,
          completedAt: true,
          completedByName: true,
          completedById: true,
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
      })
    : [];
  const visible = await checklistInspectionsInArea(session, organizationId, found);
  const records = recordsOfMonth(
    visible.flatMap((record) =>
      record.completedAt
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
    ),
    monthKey,
    timeZone,
  );
  // Исправить запись может тот, кто ведёт журналы, и автор — в день записи.
  const canManage = hasCapability(session.user, "journals.manage");
  const correctable = canFill
    ? visible
        .filter((record) =>
          canCorrectRecord({
            manager: canManage,
            userId: session.user.id,
            authorId: record.completedById ?? record.createdById,
            completedAt: record.completedAt,
            now,
            timeZone,
          }),
        )
        .map((record) => record.id)
    : [];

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
  // «Как в прошлый раз»: последняя запись журнала в области человека, из любого месяца.
  let repeat: ReturnType<typeof repeatAnswers> | null = null;
  if (canFill && unlocked && columns.length > 0) {
    const recent = await db.checklistInspection.findMany({
      where: { organizationId, templateId: journal.id, status: "completed" },
      select: { id: true, snapshot: true, answers: true, createdById: true, assignmentId: true },
      orderBy: { completedAt: "desc" },
      take: 20,
    });
    const last = (await checklistInspectionsInArea(session, organizationId, recent))[0];
    const answers = last ? repeatAnswers(definition, last) : {};
    repeat = Object.keys(answers).length > 0 ? answers : null;
  }
  // Тому, кто ведёт журналы, — кто заполняет: выбранные должности или все с доступом.
  let fillers = "";
  let fillersGone = false;
  if (canManage) {
    const chosen = new Set(journal.sheet.positionIds);
    const names = chosen.size > 0 ? (await ownJournalPositionChoices(organizationId)).filter((position) => chosen.has(position.id)).map((position) => position.name) : [];
    fillersGone = chosen.size > 0 && names.length === 0;
    fillers = chosen.size === 0 ? t("fillersAll") : names.length > 0 ? t("fillers", { names: names.join(", ") }) : "";
  }
  const description = [frequency ? t("frequency", { text: frequency }) : "", fillers].filter(Boolean).join(" · ");
  const compact = records.map((record) => ownJournalRecordRow(columns, record, { ...OWN_JOURNAL_COMPACT_LABELS, na: tSheet("naShort") }, true));

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader eyebrow={t("eyebrow")} title={journal.title} description={description || undefined} />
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
          hasScore: ownJournalShowsScore(ownJournalScoring(journal.sheet), definition),
          hasNotes: ownJournalHasNotes(definition),
          monthKey,
          currentMonthKey,
          recordsInMonth: records.length,
          entryDefinition: canFill && unlocked && monthKey === currentMonthKey && columns.length > 0 ? definition : null,
          repeat,
          correctable,
          today: localMoment(now, timeZone)?.day ?? 0,
        }}
        orgName={resolveOrgJournalName(organization)}
        timeZone={timeZone}
        canFill={canFill}
        canManage={canManage}
        unlocked={unlocked}
        openFill={query.fill === "1"}
        fillersGone={fillersGone}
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
          canSchedule: canAdministerOrganization(session.user),
        }}
      />
    </div>
  );
}
