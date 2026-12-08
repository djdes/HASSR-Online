import type { Session } from "next-auth";
import { db } from "@/lib/db";
import { hasPlanFeature } from "@/lib/billing.server";
import { hasCapability } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { checklistDefinitionSchema } from "@/lib/custom-checklists";
import { localClock, worksAtBuilding, type LocalClock } from "@/lib/checklist-assignments";
import {
  assignmentState,
  completedDayKeysByAssignment,
  listAssignmentRows,
  loadAssignmentContext,
  recipientsOf,
  type AssignmentContext,
  type AssignmentRow,
} from "@/lib/checklist-assignments.server";
import { loadAssignmentScope } from "@/lib/checklist-assignments.api";
import { assignmentFormInArea, assignmentInArea, assignmentRowsInArea } from "@/lib/checklist-point-scope";
import { OWN_JOURNAL_KIND, ownJournalFillAllowed, ownJournalInArea, parseOwnJournalSheet, type OwnJournalSheet } from "@/lib/own-journals";
import { ownJournalExcludedUserIds, ownJournalViewer } from "@/lib/own-journals.server";
import { ownJournalColumns, ownJournalRecordRow, type OwnJournalLabels } from "@/lib/own-journal-sheet";
import {
  journalTodayStatus,
  ownJournalViolationNotice,
  pickScheduleForRecord,
  type JournalToday,
  type ViolationNotice,
} from "@/lib/own-journal-schedule";

/**
 * Расписание своего журнала на сервере (2026-12-08): строки расписания со
 * статусом периода, статус «сегодня» для человека, выбор расписания новой
 * записи и сообщение о нарушении. Расписание хранится назначением
 * (`ChecklistAssignment`) на шаблон-журнал.
 */

type Viewer = Session["user"];

/** Руководство видит расписания своей области, сотрудник — только свои. */
function seesArea(user: Viewer): boolean {
  return hasFullWorkspaceAccess(user) || hasCapability(user, "admin.full");
}

function rowsOfViewer(rows: readonly AssignmentRow[], user: Viewer): AssignmentRow[] {
  return seesArea(user) ? [...rows] : rows.filter((row) => row.recipients.some((person) => person.id === user.id));
}

export type JournalSchedulePerson = {
  id: string;
  name: string;
  positionName: string | null;
  jobPositionId: string | null;
  buildingIds: string[];
  isActive: boolean;
  archivedAt: null;
  hasTelegram: boolean;
  canRun: boolean;
  manager: boolean;
};

export type JournalScheduleView = {
  /** Расписания журнала в области человека. */
  rows: AssignmentRow[];
  /** Статус журнала сегодня для человека; null — сегодня от него ничего не ждут. */
  today: JournalToday | null;
  clock: LocalClock;
  /** Кого и что предложить в окне расписания (точки — только точки журнала). */
  form: { buildings: { id: string; name: string }[]; positions: { id: string; name: string }[]; people: JournalSchedulePerson[] };
};

/** Расписание одного журнала: строки, статус для человека и данные окна. */
export async function loadJournalSchedule(
  session: Session,
  organizationId: string,
  journal: { id: string; sheet: OwnJournalSheet },
  now: Date,
): Promise<JournalScheduleView> {
  const { context, area } = await loadAssignmentScope(session, organizationId);
  const [all, excluded] = await Promise.all([
    listAssignmentRows(organizationId, now, context, { kind: OWN_JOURNAL_KIND, templateId: journal.id }),
    ownJournalExcludedUserIds(organizationId, journal.sheet.positionIds),
  ]);
  // «Кто заполняет»: расписание на точку ждёт запись только от тех, кому журнал ведётся.
  const rows = assignmentRowsInArea(area, all).map((row) =>
    excluded.size ? { ...row, recipients: row.recipients.filter((person) => !excluded.has(person.id)) } : row,
  );
  const form = assignmentFormInArea(area, context);
  const onJournal = (id: string) => journal.sheet.buildingIds.length === 0 || journal.sheet.buildingIds.includes(id);
  return {
    rows,
    today: journalTodayStatus(rowsOfViewer(rows, session.user).map((row) => ({ status: row.state.status, dueTime: row.dueTime, active: row.active }))),
    clock: localClock(now, context.timeZone),
    form: {
      buildings: form.buildings.filter((building) => onJournal(building.id)),
      positions: form.positions.map((position) => ({ id: position.id, name: position.name })),
      people: form.people.map((person) => ({
        id: person.id,
        name: person.name,
        positionName: person.positionName,
        jobPositionId: person.jobPositionId,
        buildingIds: person.buildingIds,
        isActive: person.isActive,
        archivedAt: null,
        hasTelegram: !!person.telegramChatId,
        canRun: person.canRun,
        manager: person.manager,
      })),
    },
  };
}

export type OwnJournalTodayRow = {
  journalId: string;
  title: string;
  today: JournalToday;
  /** Расписания журнала, включая паузу — для слов на карточке. */
  schedule: Pick<AssignmentRow, "frequency" | "weekday" | "monthDay" | "dueTime" | "active">[];
};

/**
 * Журналы с расписанием в области человека: статус «сегодня» (null — сегодня
 * не ждут) и само расписание. Без возможности тарифа — пусто: журнал нельзя
 * заполнить, напоминать о нём незачем.
 */
export async function ownJournalSchedules(
  session: Session,
  organizationId: string,
  now: Date,
): Promise<Map<string, { title: string; today: JournalToday | null; schedule: OwnJournalTodayRow["schedule"] }>> {
  const result = new Map<string, { title: string; today: JournalToday | null; schedule: OwnJournalTodayRow["schedule"] }>();
  if (!(await hasPlanFeature(organizationId, "ownJournals"))) return result;
  const { context, area } = await loadAssignmentScope(session, organizationId);
  const [all, journals] = await Promise.all([
    listAssignmentRows(organizationId, now, context, { kind: OWN_JOURNAL_KIND }),
    db.checklistTemplate.findMany({ where: { organizationId, kind: OWN_JOURNAL_KIND, archived: false }, select: { id: true, title: true, sheet: true } }),
  ]);
  const rows = assignmentRowsInArea(area, all);
  const sheets = journals.map((journal) => ({ ...journal, sheet: parseOwnJournalSheet(journal.sheet) }));
  // «Кто заполняет»: должность человека читается, только если хоть один журнал её спрашивает.
  const viewer = sheets.some((journal) => journal.sheet.positionIds.length > 0) ? await ownJournalViewer(session) : null;
  for (const journal of sheets) {
    if (!ownJournalInArea(journal.sheet, area.points)) continue;
    if (viewer && !ownJournalFillAllowed(journal.sheet, viewer)) continue;
    const own = rows.filter((row) => row.templateId === journal.id);
    if (own.length === 0) continue;
    result.set(journal.id, {
      title: journal.title,
      today: journalTodayStatus(rowsOfViewer(own, session.user).map((row) => ({ status: row.state.status, dueTime: row.dueTime, active: row.active }))),
      schedule: own.map((row) => ({ frequency: row.frequency, weekday: row.weekday, monthDay: row.monthDay, dueTime: row.dueTime, active: row.active })),
    });
  }
  return result;
}

const TODAY_ORDER = { overdue: 0, pending: 1, done: 2 } as const;

/** «Свои журналы сегодня» для главной: только журналы, по которым сегодня есть срок. */
export async function ownJournalsToday(session: Session, organizationId: string, now: Date): Promise<OwnJournalTodayRow[]> {
  const rows: OwnJournalTodayRow[] = [];
  for (const [journalId, item] of await ownJournalSchedules(session, organizationId, now)) {
    if (item.today) rows.push({ journalId, title: item.title, today: item.today, schedule: item.schedule });
  }
  return rows.sort(
    (a, b) => TODAY_ORDER[a.today.status] - TODAY_ORDER[b.today.status] || a.today.dueTime.localeCompare(b.today.dueTime) || a.title.localeCompare(b.title),
  );
}

/**
 * Расписание, к которому относится новая запись человека (см.
 * `pickScheduleForRecord`); null — запись вне расписания.
 */
export async function scheduleForNewRecord(input: { session: Session; organizationId: string; journalId: string; now: Date }): Promise<string | null> {
  const assignments = await db.checklistAssignment.findMany({
    where: { organizationId: input.organizationId, templateId: input.journalId, active: true },
  });
  if (assignments.length === 0) return null;
  const { context, area } = await loadAssignmentScope(input.session, input.organizationId);
  const clock = localClock(input.now, context.timeZone);
  const done = await completedDayKeysByAssignment(assignments, context.timeZone, input.now);
  const userId = input.session.user.id;
  return pickScheduleForRecord(
    assignments.map((assignment) => ({
      id: assignment.id,
      dueTime: assignment.dueTime,
      status: assignmentState(assignment, clock, done.get(assignment.id) ?? [], context.timeZone).status,
      mine: recipientsOf(assignment, context).some((person) => person.id === userId),
      inArea: assignmentInArea(area, assignment),
    })),
    { manager: hasCapability(input.session.user, "admin.full") },
  );
}

/** Подписи ответов в сообщении о нарушении (Telegram — по-русски, как соседние). */
const NOTICE_LABELS: OwnJournalLabels = {
  yes: "Да",
  no: "Нет",
  na: "Н/п",
  checked: "Да",
  unchecked: "Нет",
  signed: "Подписано",
  photos: (count) => `фото: ${count}`,
};

type NoticeInput = Parameters<typeof ownJournalViolationNotice>[0];

/** Руководители области записи: точка расписания, иначе точки автора (пусто — вся компания). */
function managersOfRecord(
  context: AssignmentContext,
  assignment: { targetKind: string; targetId: string } | null,
  authorId: string,
): NoticeInput["managers"] {
  const live = context.buildings.map((building) => building.id);
  const author = context.people.find((person) => person.id === authorId);
  const points = assignment?.targetKind === "building" ? [assignment.targetId] : (author?.buildingIds ?? []).filter((id) => live.includes(id));
  return context.people
    .filter((person) => person.manager && (points.length === 0 || points.some((point) => worksAtBuilding(person, point, live))))
    .map((person) => ({ id: person.id, telegramChatId: person.telegramChatId }));
}

async function loadViolationNoticeInput(inspectionId: string): Promise<(NoticeInput & { organizationId: string }) | null> {
  const inspection = await db.checklistInspection.findUnique({
    where: { id: inspectionId },
    select: {
      id: true,
      organizationId: true,
      templateId: true,
      title: true,
      status: true,
      createdById: true,
      completedById: true,
      completedByName: true,
      completedAt: true,
      snapshot: true,
      answers: true,
      evidence: true,
      result: true,
      template: { select: { kind: true, title: true } },
      assignment: { select: { targetKind: true, targetId: true, verifierUserId: true } },
    },
  });
  if (!inspection || inspection.template.kind !== OWN_JOURNAL_KIND) return null;
  const definition = checklistDefinitionSchema.safeParse(inspection.snapshot);
  const columns = definition.success ? ownJournalColumns(definition.data) : [];
  const row = ownJournalRecordRow(
    columns,
    {
      id: inspection.id,
      completedAt: (inspection.completedAt ?? new Date()).toISOString(),
      completedByName: inspection.completedByName ?? "",
      snapshot: inspection.snapshot,
      answers: inspection.answers,
      evidence: inspection.evidence,
      result: inspection.result,
    },
    NOTICE_LABELS,
  );
  const violations = columns.flatMap((column) => (row.cells[column.id]?.violation ? [{ title: column.title, value: row.cells[column.id].text }] : []));
  const context = await loadAssignmentContext(inspection.organizationId);
  const reportId = inspection.assignment?.verifierUserId ?? null;
  const report = reportId ? context.people.find((person) => person.id === reportId) : null;
  return {
    organizationId: inspection.organizationId,
    record: {
      journalId: inspection.templateId,
      title: inspection.template.title,
      status: inspection.status,
      completedById: inspection.completedById,
      completedByName: inspection.completedByName,
    },
    violations,
    reportTo: report ? { id: report.id, telegramChatId: report.telegramChatId } : null,
    managers: managersOfRecord(context, inspection.assignment, inspection.completedById ?? inspection.createdById),
  };
}

type TelegramSender = (
  chatId: string,
  text: string,
  opts: { userId: string; reply_markup?: unknown; delivery?: { organizationId: string; kind: string; dedupeKey: string } },
) => Promise<boolean>;

/**
 * Запись журнала сохранили с нарушением — сообщение в Telegram (кому — см.
 * `ownJournalViolationNotice`) с кнопкой «Открыть журнал». Загрузку и
 * отправку можно подменить (тесты). Одно сообщение на запись и человека.
 */
export async function notifyOwnJournalViolation(
  inspectionId: string,
  deps: {
    load?: (id: string) => Promise<(NoticeInput & { organizationId: string }) | null>;
    send?: TelegramSender;
    miniAppUrl?: (path: string) => string | null;
    /** Кто исправил запись: о своём исправлении человеку не пишем. */
    skipUserId?: string;
  } = {},
): Promise<{ sent: number; reason?: string; notice?: Extract<ViolationNotice, { send: unknown }> }> {
  const input = await (deps.load ?? loadViolationNoticeInput)(inspectionId);
  if (!input) return { sent: 0, reason: "not-found" };
  const notice = ownJournalViolationNotice({ ...input, skipUserId: deps.skipUserId });
  if ("skip" in notice) return { sent: 0, reason: notice.skip };
  const send: TelegramSender = deps.send ?? (async (chatId, body, opts) => (await import("@/lib/telegram")).sendTelegramMessage(chatId, body, opts));
  let resolveUrl = deps.miniAppUrl;
  if (!resolveUrl) {
    const { buildMiniAppUrl, getMiniAppBaseUrlFromEnv } = await import("@/lib/journal-obligation-links");
    const base = getMiniAppBaseUrlFromEnv();
    resolveUrl = (path) => buildMiniAppUrl(base, path);
  }
  const url = resolveUrl(notice.path);
  const results = await Promise.allSettled(
    notice.send.map((item) =>
      send(item.chatId, notice.text, {
        userId: item.userId,
        ...(url ? { reply_markup: { inline_keyboard: [[{ text: "Открыть журнал", web_app: { url } }]] } } : {}),
        delivery: { organizationId: input.organizationId, kind: "own_journal_violation", dedupeKey: `own-journal-violation:${inspectionId}:${item.userId}` },
      }),
    ),
  );
  return { sent: results.filter((result) => result.status === "fulfilled" && result.value).length, notice };
}
