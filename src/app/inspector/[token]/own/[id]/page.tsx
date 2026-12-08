import Link from "next/link";
import { notFound } from "next/navigation";

import { ElectronicMark } from "@/components/inspector/electronic-mark";
import { Desk, Sheet, StatusSheet, SERIF } from "@/components/inspector/paper";
import { PeriodPicker, periodQuery } from "@/components/inspector/period-picker";
import { OwnJournalSheet } from "@/components/own-journals/own-journal-sheet";
import { buildingPrintName } from "@/lib/building-scope";
import { buildDocumentOrgBlock } from "@/lib/document-org-block";
import { logInspectorEvent } from "@/lib/inspector-access";
import { monthKeysOfPeriod } from "@/lib/inspector-own-journals";
import { loadInspectorOwnJournal, loadInspectorOwnJournalRecords } from "@/lib/inspector-own-journals.server";
import { loadInspectorPage } from "@/lib/inspector-page";
import { formatDayKeyRu, inspectorControlCode } from "@/lib/inspector-qr";
import { ownJournalReaderWords } from "@/lib/own-journal-files.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import { daysInMonthKey, monthKeyOf, ownJournalMonthSheet, parseMonthKey } from "@/lib/own-journal-sheet";
import { ownJournalScoring } from "@/lib/own-journals";
import { ownJournalFrequencyText } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Журнал для проверяющих",
  robots: { index: false, follow: false },
};

const MONTH_NAME = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });

/** «Декабрь 2026». */
function monthTitle(monthKey: string): string {
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return monthKey;
  const text = MONTH_NAME.format(new Date(Date.UTC(parsed.year, parsed.month - 1, 1))).replace(/\s*г\.?$/, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Свой журнал организации для проверяющего («Пришла проверка», 2026-12-08):
 * листы журнала по месяцам периода — тот же лист А4, что на странице журнала в
 * кабинете, только для чтения: без строки ввода и без действий. На листе —
 * записи, сделанные в выбранный период; у ссылки на точку — записи этой точки.
 * Скрытый, архивный, чужой журнал и журнал другой точки — «не найдено».
 */
export default async function InspectorOwnJournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token, id } = await params;
  const ctx = await loadInspectorPage(token, await searchParams);
  if (ctx.kind === "status") {
    if (ctx.notFound) notFound();
    return <StatusSheet title={ctx.title} message={ctx.message} />;
  }
  const { access, period, viewer } = ctx;
  const journal = await loadInspectorOwnJournal(access, id);
  if (!journal) notFound();

  const organizationId = access.token.organizationId;
  const timeZone = access.org.timezone || "Europe/Moscow";
  const [records, words, frequency] = await Promise.all([
    loadInspectorOwnJournalRecords(access, journal.id, period.from, period.to),
    ownJournalReaderWords(),
    scheduleWords().then((daysWords) => ownJournalFrequencyText(organizationId, journal, daysWords)),
  ]);
  const currentMonthKey = monthKeyOf(new Date(), timeZone);
  const scoring = ownJournalScoring(journal.sheet);
  // Листы — месяцы периода, в которых есть записи; новые сверху.
  const sheets = monthKeysOfPeriod(period.from, period.to)
    .map((monthKey) => ({
      monthKey,
      sheet: ownJournalMonthSheet({ structure: journal.definition, scoring, records, monthKey, timeZone, labels: words.labels, naShort: words.naShort }),
    }))
    .filter((item) => item.sheet.records > 0);

  await logInspectorEvent({
    access,
    headers: ctx.headers,
    action: "inspector.view",
    viewer,
    details: {
      kind: "own_journal_page",
      journalId: journal.id,
      journal: journal.title,
      from: period.from,
      to: period.to,
      months: sheets.map((item) => item.monthKey),
    },
  });

  const block = buildDocumentOrgBlock({ org: access.org });
  const orgTitle = block.org.journalName;
  const generatedAt = new Date().toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short", timeZone });
  const q = periodQuery(period);
  const base = `/inspector/${token}`;
  const outline =
    "inline-flex h-10 shrink-0 items-center justify-center self-start rounded-[4px] border border-[#141821] bg-white px-4 text-[14px] font-medium text-[#141821] transition-colors duration-150 hover:bg-[#141821] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1f3a8a]/35";

  return (
    <Desk>
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6 sm:gap-8">
        <Sheet className="max-w-none px-5 pb-6 pt-5 sm:px-10 sm:pb-8 sm:pt-7">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[#141821] pb-2 text-[12.5px] text-[#5b6170]">
            <Link
              href={`${base}${q}`}
              className="underline-offset-4 transition-colors duration-150 hover:text-[#141821] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1f3a8a]/35"
              data-back
            >
              ← Опись журналов
            </Link>
            <span className="flex min-w-0 items-center gap-2">
              {block.brand.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={block.brand.logoUrl} alt="" className="h-5 w-auto max-w-[80px] shrink-0 object-contain" data-org-logo />
              ) : null}
              <span className="min-w-0 truncate">
                {orgTitle}
                {access.building ? <span data-inspector-point> · {buildingPrintName(access.building)}</span> : null}
              </span>
            </span>
          </div>
          <h1 className={`${SERIF} mt-5 text-[24px] leading-[1.2] sm:text-[30px]`} data-journal-title>
            {journal.title}
          </h1>
          <p className="mt-1.5 text-[14px] tabular-nums text-[#5b6170]" data-own-journal-summary>
            Период: {formatDayKeyRu(period.from)} - {formatDayKeyRu(period.to)}
            {records.length > 0 ? `, записей: ${records.length}` : ""}
          </p>
          {frequency ? <p className="mt-1 text-[14px] text-[#5b6170]">Периодичность контроля: {frequency}</p> : null}
          <div className="mt-5 border-t border-[#e3e5ea] pt-4">
            <PeriodPicker basePath={`${base}/own/${journal.id}`} period={period} window={access.window} />
          </div>
        </Sheet>

        {sheets.length === 0 ? (
          <Sheet className="max-w-none px-6 py-12 text-center">
            <p className={`${SERIF} text-[20px]`}>За выбранный период записей нет</p>
            <p className="mx-auto mt-2 max-w-[460px] text-[14px] leading-relaxed text-[#5b6170]">
              Журнал не вёлся в эти даты или заполняется по событию. Выберите другой период выше.
            </p>
          </Sheet>
        ) : null}

        {sheets.map(({ monthKey, sheet }, index) => {
          const open = monthKey >= currentMonthKey;
          const signers = [...new Set(sheet.rows.map((row) => row.signer).filter(Boolean))];
          const monthRecords = sheet.rows.map((row) => `${row.id}:${row.edited?.at ?? row.completedAt}`);
          return (
            <article key={monthKey} className="flex flex-col gap-4" data-own-journal-month={monthKey}>
              <header className="flex flex-col gap-2 px-1 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[12.5px] tabular-nums text-[#5b6170]">
                    Лист {index + 1} из {sheets.length}
                    {open ? ", ведётся" : ""}
                  </p>
                  <h2 className={`${SERIF} text-[19px] leading-snug`}>{monthTitle(monthKey)}</h2>
                  <p className="text-[13px] tabular-nums text-[#5b6170]">записей на листе: {sheet.records}</p>
                </div>
                <a href={`/api/inspector/${token}/own/${journal.id}/pdf${q ? `${q}&` : "?"}month=${monthKey}`} className={outline} data-own-journal-pdf>
                  Скачать PDF
                </a>
              </header>

              <Sheet className="max-w-none px-3 py-4 sm:px-6 sm:py-6">
                <OwnJournalSheet
                  orgName={orgTitle}
                  title={journal.title}
                  frequency={frequency}
                  form={journal.sheet.form}
                  groups={sheet.groups}
                  rows={sheet.rows}
                  grid={sheet.grid}
                  hasScore={sheet.hasScore}
                  hasNotes={sheet.hasNotes}
                  timeZone={timeZone}
                  startedAt={`${monthKey}-01`}
                  finishedAt={open ? null : `${monthKey}-${String(daysInMonthKey(monthKey)).padStart(2, "0")}`}
                />
              </Sheet>

              <div className="border-t border-dashed border-[#c3c7cf] pt-5">
                <ElectronicMark
                  orgName={block.org.shortName}
                  inn={block.org.inn}
                  journal={journal.title}
                  period={monthTitle(monthKey)}
                  generatedAt={generatedAt}
                  responsible={signers.length ? signers.slice(0, 3).join(", ") : null}
                  controlCode={inspectorControlCode([journal.id, monthKey, String(journal.version), ...monthRecords])}
                />
              </div>
            </article>
          );
        })}
      </div>
    </Desk>
  );
}
