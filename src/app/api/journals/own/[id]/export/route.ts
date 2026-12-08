import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checklistInspectionsInArea } from "@/lib/custom-checklists.server";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import { parseOwnJournalExportFormat } from "@/lib/own-journal-export";
import { ownJournalMonthFileResponse, ownJournalReaderWords } from "@/lib/own-journal-files.server";
import { scheduleSummary } from "@/lib/own-journal-schedule";
import { loadJournalSchedule } from "@/lib/own-journal-schedule.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import { monthKeyOf, parseMonthKey } from "@/lib/own-journal-sheet";
import { OWN_JOURNAL_NOT_FOUND, loadOwnJournal, loadOwnJournalMonthRecords, requireOwnJournalAccess } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/journals/own/[id]/export?format=xlsx|pdf&month=ГГГГ-ММ — файл месяца:
 * та же таблица, что на листе страницы. Доступ — как на чтение журнала (точка и
 * «Кто заполняет»); возможность тарифа не нужна, как для чтения и печати.
 */
export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("read");
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const url = new URL(request.url);
  const format = parseOwnJournalExportFormat(url.searchParams.get("format"));
  const monthKey = url.searchParams.get("month") ?? "";
  if (!format) return NextResponse.json({ error: "Формат файла — xlsx или pdf" }, { status: 400 });
  if (!parseMonthKey(monthKey)) return NextResponse.json({ error: "Месяц — в виде ГГГГ-ММ" }, { status: 400 });

  const journal = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });

  const now = new Date();
  const [organization, found, schedule, daysWords, words] = await Promise.all([
    db.organization.findUnique({
      where: { id: auth.organizationId },
      select: { name: true, journalShortName: true, legalProfileJson: true, timezone: true },
    }),
    loadOwnJournalMonthRecords(auth.organizationId, journal.id, monthKey),
    loadJournalSchedule(auth.session, auth.organizationId, journal, now),
    scheduleWords(),
    ownJournalReaderWords(),
  ]);
  const timeZone = organization?.timezone || "Europe/Moscow";
  // Те же записи, что человек видит на странице: в его области.
  const records = await checklistInspectionsInArea(auth.session, auth.organizationId, found);
  return ownJournalMonthFileResponse({
    format,
    organizationName: resolveOrgJournalName(organization),
    journal,
    records,
    monthKey,
    monthOpen: monthKey >= monthKeyOf(now, timeZone),
    timeZone,
    // Периодичность — как в шапке листа: своя подпись журнала, без неё — расписание словами.
    frequency: journal.sheet.frequency || scheduleSummary(schedule.rows, daysWords),
    words,
  });
}
