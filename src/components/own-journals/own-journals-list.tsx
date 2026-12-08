"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { CalendarClock, CalendarDays, CheckCircle2, MapPin, PencilRuler, Rows3, ShieldAlert } from "lucide-react";
import type { OwnJournalForm } from "@/lib/own-journals";
import type { JournalToday } from "@/lib/own-journal-schedule";
import { formatOwnJournalMoment } from "@/lib/own-journal-sheet";
import { OwnJournalCreateButton, type OwnJournalPoint } from "./own-journal-entry";

/** Список своих журналов организации: карточка — название, вид листа, записи, точки. */
export type OwnJournalListItem = {
  id: string;
  title: string;
  form: OwnJournalForm;
  frequency: string;
  buildingIds: string[];
  criteria: number;
  records: number;
  lastRecordAt: string | null;
  /** Статус по расписанию сегодня; null — сегодня от человека записи не ждут. */
  today: JournalToday | null;
};

const TODAY_TONE = { pending: "text-[#3848c7]", overdue: "text-[#a13a32]", done: "text-[#136b2a]" } as const;
const TODAY_ICON = { pending: CalendarClock, overdue: ShieldAlert, done: CheckCircle2 } as const;

export function OwnJournalsList({
  journals,
  unlocked,
  canManage,
  points,
  pointNames,
  timeZone,
}: {
  journals: OwnJournalListItem[];
  unlocked: boolean;
  canManage: boolean;
  points: OwnJournalPoint[];
  /** Названия точек организации; пусто — журналы не делятся по точкам. */
  pointNames: Record<string, string>;
  timeZone: string;
}) {
  const t = useTranslations("ownJournals.list");
  const tRoot = useTranslations("ownJournals");
  const tToday = useTranslations("ownJournals.schedule.card");
  const perPoint = Object.keys(pointNames).length > 0;

  if (journals.length === 0) {
    return (
      <section className="rounded-3xl bg-white px-5 py-10 text-center md:px-8" data-own-journals-empty>
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
          <PencilRuler className="size-6" aria-hidden />
        </span>
        <h2 className="mt-4 text-[18px] font-semibold text-[#0b1024]">{t("emptyTitle")}</h2>
        <p className="mx-auto mt-1.5 max-w-[520px] text-[14px] leading-[1.55] text-[#6f7282]">{canManage ? t("emptyHint") : t("emptyHintEmployee")}</p>
        {canManage ? (
          <div className="mt-5 flex justify-center">
            <OwnJournalCreateButton unlocked={unlocked} points={points} />
          </div>
        ) : null}
        <ol className="mx-auto mt-8 grid max-w-[760px] gap-3 text-left sm:grid-cols-3">
          {(["build", "fill", "print"] as const).map((key, index) => (
            <li key={key} className="rounded-2xl bg-[var(--app-veil)] p-4">
              <p className="text-[12px] font-semibold tabular-nums text-[#5566f6]">{index + 1}</p>
              <p className="mt-1 text-[14px] font-semibold text-[#0b1024]">{t(`steps.${key}.title`)}</p>
              <p className="mt-1 text-[13px] leading-[1.5] text-[#6f7282]">{t(`steps.${key}.hint`)}</p>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-own-journals-list>
      {journals.map((journal) => {
        const where = !perPoint
          ? null
          : journal.buildingIds.length === 0
            ? t("allPoints")
            : journal.buildingIds
                .map((id) => pointNames[id])
                .filter(Boolean)
                .join(", ");
        return (
          <li key={journal.id} className="relative flex flex-col rounded-3xl bg-white p-5 transition-colors duration-150 hover:bg-[#fafbff]" data-own-journal-card={journal.id}>
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
                {journal.form === "rows" ? <Rows3 className="size-5" aria-hidden /> : <CalendarDays className="size-5" aria-hidden />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[16px] font-semibold leading-tight text-[#0b1024]">
                  <Link href={`/journals/own/${journal.id}`} className="after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:ring-4 focus-visible:after:ring-[#5566f6]/15">
                    {journal.title}
                  </Link>
                </h2>
                <p className="mt-1 text-[12.5px] text-[#6f7282]">
                  {tRoot("mark")} · {t(`forms.${journal.form}`)}
                  {journal.frequency ? ` · ${journal.frequency}` : ""}
                </p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <dt className="text-[#6f7282]">{t("criteria")}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-[#0b1024]">{journal.criteria}</dd>
              </div>
              <div>
                <dt className="text-[#6f7282]">{t("records")}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-[#0b1024]">{journal.records}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[13px] text-[#3c4053]">
              {journal.lastRecordAt ? t("lastRecord", { moment: formatOwnJournalMoment(journal.lastRecordAt, timeZone) }) : t("noRecords")}
            </p>
            {unlocked && journal.today ? (
              <p className={`mt-1.5 flex items-center gap-1.5 text-[13px] font-medium ${TODAY_TONE[journal.today.status]}`} data-own-journal-card-today={journal.today.status}>
                {(() => {
                  const Icon = TODAY_ICON[journal.today.status];
                  return <Icon className="size-4 shrink-0" aria-hidden />;
                })()}
                {tToday(journal.today.status, { time: journal.today.dueTime })}
              </p>
            ) : null}
            {where ? (
              <p className="mt-1.5 flex items-start gap-1.5 text-[12.5px] text-[#6f7282]">
                <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0">{where}</span>
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
