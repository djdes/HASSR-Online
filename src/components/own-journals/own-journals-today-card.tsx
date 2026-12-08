import Link from "next/link";
import { CalendarClock, CheckCircle2, NotebookPen, ShieldAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ownJournalPath } from "@/lib/own-journal-schedule";
import type { OwnJournalTodayRow } from "@/lib/own-journal-schedule.server";

const MAX_ROWS = 5;
const TONE = { pending: "text-[#3848c7]", overdue: "text-[#a13a32]", done: "text-[#136b2a]" } as const;
const ICON = { pending: CalendarClock, overdue: ShieldAlert, done: CheckCircle2 } as const;

/**
 * «Свои журналы сегодня» на главной (2026-12-08): журналы с расписанием, по
 * которым сегодня ждут запись от человека (у руководителя — от его точек).
 * Строка ведёт сразу в заполнение. Сегодня ничего не ждут — плашки нет.
 */
export async function OwnJournalsTodayCard({ rows }: { rows: OwnJournalTodayRow[] }) {
  if (rows.length === 0) return null;
  const t = await getTranslations("ownJournals.schedule");
  const done = rows.filter((row) => row.today.status === "done").length;
  const shown = rows.slice(0, MAX_ROWS);
  const hidden = rows.length - shown.length;
  return (
    <div className="rounded-3xl bg-white p-5" data-own-journals-today>
      <div className="flex items-center gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
          <NotebookPen className="size-5" aria-hidden />
        </span>
        <h2 className="min-w-0 flex-1 text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">
          <Link href="/journals/own" className="rounded-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15">
            {t("dashboard.title")}
          </Link>
        </h2>
        <p className={`shrink-0 text-[13px] font-medium tabular-nums ${done === rows.length ? "text-[#136b2a]" : "text-[#6f7282]"}`} data-own-journals-today-count>
          {done === rows.length ? t("dashboard.allDone") : t("dashboard.count", { done: String(done), total: String(rows.length) })}
        </p>
      </div>
      <ul className="mt-3 space-y-1.5 sm:pl-[60px]">
        {shown.map((row) => {
          const Icon = ICON[row.today.status];
          const waiting = row.today.status !== "done";
          return (
            <li key={row.journalId} data-own-journals-today-row={row.today.status}>
              <Link
                href={ownJournalPath(row.journalId, waiting)}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-[var(--app-veil)] px-3.5 py-2.5 text-[13.5px] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              >
                <span className="min-w-0 flex-1 basis-[160px] font-medium text-[#0b1024] [overflow-wrap:anywhere]">{row.title}</span>
                <span className={`flex items-center gap-1.5 font-medium ${TONE[row.today.status]}`}>
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {t(`card.${row.today.status}`, { time: row.today.dueTime })}
                </span>
                <span className="font-medium text-[#5566f6]">{waiting ? t("dashboard.fill") : t("dashboard.open")}</span>
              </Link>
            </li>
          );
        })}
        {hidden > 0 ? (
          <li>
            <Link href="/journals/own" className="rounded-md text-[13px] font-medium text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15">
              +{hidden}
            </Link>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
