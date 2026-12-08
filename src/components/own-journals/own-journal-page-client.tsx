"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Archive, ChevronLeft, ChevronRight, Copy, Download, FileSpreadsheet, FileText, History, NotebookPen, PencilRuler, Printer, QrCode } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import type { LocalClock } from "@/lib/checklist-assignments";
import type { ChecklistAnswers, ChecklistDefinition } from "@/lib/custom-checklists";
import type { OwnJournalForm } from "@/lib/own-journals";
import { ownJournalExportPath, type OwnJournalExportFormat } from "@/lib/own-journal-export";
import type { JournalToday } from "@/lib/own-journal-schedule";
import { formatOwnJournalMoment, parseMonthKey, shiftMonthKey, type OwnJournalColumnGroup, type OwnJournalDayGrid, type OwnJournalRow } from "@/lib/own-journal-sheet";
import { OWN_BUTTON_PRIMARY, OWN_BUTTON_SOFT, OwnJournalPaywallDialog, OwnJournalPlanCaption } from "./own-journal-entry";
import { OwnJournalFillDialog } from "./own-journal-fill-dialog";
import { useSheetEntry, type SheetEntryStart } from "./own-journal-inline-entry";
import { OwnJournalQrDialog } from "./own-journal-qr-dialog";
import { OwnJournalSchedule, OwnJournalTodayStrip, type OwnJournalScheduleForm, type OwnJournalScheduleRow } from "./own-journal-schedule";
import { OwnJournalSheet } from "./own-journal-sheet";

/**
 * Страница своего журнала: лист А4 за выбранный месяц, «Заполнить», «Печать»,
 * «Скачать» (Excel и PDF месяца), «Изменить журнал», «QR-код». Без возможности
 * тарифа журнал читается, печатается и скачивается, а «Заполнить», «Изменить» и
 * «QR-код» открывают окно тарифа.
 */
export type OwnJournalScheduleData = {
  rows: OwnJournalScheduleRow[];
  /** Чего сегодня ждут от человека; null — ничего. */
  today: JournalToday | null;
  form: OwnJournalScheduleForm;
  clock: LocalClock;
  /** Руководитель (`admin.full`) настраивает расписание. */
  canSchedule: boolean;
};

export type OwnJournalPageData = {
  id: string;
  title: string;
  /** Периодичность на листе: своя подпись журнала, без неё — расписание словами. */
  frequency: string;
  form: OwnJournalForm;
  groups: OwnJournalColumnGroup[];
  rows: OwnJournalRow[];
  grid: OwnJournalDayGrid;
  hasScore: boolean;
  hasNotes: boolean;
  monthKey: string;
  currentMonthKey: string;
  /** Записей за месяц больше, чем дней с записями: на листе «По дням» видна последняя за день. */
  recordsInMonth: number;
  /** Структура для новой записи на листе; null — ввода на листе нет. */
  entryDefinition: ChecklistDefinition | null;
  /** Ответы прошлой записи для «как в прошлый раз»; null — прошлой записи нет. */
  repeat: ChecklistAnswers | null;
  /** Записи, которые человек может исправить. */
  correctable: string[];
  /** Число сегодняшнего дня в часовом поясе организации. */
  today: number;
};

const DANGER_BUTTON =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#a13a32] px-4 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#8c3029] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#a13a32]/20 disabled:opacity-60";

function monthTitle(key: string, locale: string): string {
  const parsed = parseMonthKey(key);
  if (!parsed) return key;
  const tag = locale === "uz" ? "uz-Latn-UZ" : locale === "en" ? "en-GB" : "ru-RU";
  const month = new Intl.DateTimeFormat(tag, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(parsed.year, parsed.month - 1, 1)));
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${parsed.year}`;
}

export function OwnJournalPageClient({
  journal,
  orgName,
  timeZone,
  canFill,
  canManage,
  unlocked,
  schedule,
  openFill = false,
  fillersGone = false,
}: {
  journal: OwnJournalPageData;
  orgName: string;
  timeZone: string;
  canFill: boolean;
  canManage: boolean;
  unlocked: boolean;
  schedule: OwnJournalScheduleData;
  /** `?fill=1` (кнопка напоминания в Telegram, QR-код): сразу открыть заполнение. */
  openFill?: boolean;
  /** Должностей из «Кто заполняет» больше нет — подсказка тому, кто ведёт журналы. */
  fillersGone?: boolean;
}) {
  const t = useTranslations("ownJournals.page");
  const tExport = useTranslations("ownJournals.export");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  /** Открытое окно новой записи: с чем оно открыто (набранное на листе и причина). */
  const [filling, setFilling] = useState<SheetEntryStart | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [removing, setRemoving] = useState<OwnJournalRow | null>(null);
  const [editing, setEditing] = useState<OwnJournalRow | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const isCurrent = journal.monthKey === journal.currentMonthKey;
  const parsed = parseMonthKey(journal.monthKey);
  const lastDay = parsed ? new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate() : 28;
  const hasCriteria = journal.groups.some((group) => group.columns.length > 0);
  const sheetEntry = useSheetEntry({
    journalId: journal.id,
    definition: journal.entryDefinition,
    repeat: journal.repeat,
    onSaved: () => router.refresh(),
    onLocked: () => setPaywall(true),
    onDialog: setFilling,
  });
  // «Заполнить» открывает окно с тем, что уже набрано в строке листа.
  const startFill = () => (unlocked ? setFilling({ answers: sheetEntry.answers, reason: null }) : setPaywall(true));
  const correctable = useMemo(() => new Set(journal.correctable), [journal.correctable]);
  const startEdit = (row: OwnJournalRow) => (unlocked ? setEditing(row) : setPaywall(true));
  // «По дням»: столбец ввода есть, пока за сегодня нет записи.
  const entryOnSheet = !!sheetEntry.entry && (journal.form === "rows" || journal.grid.signers[journal.today] === undefined);
  // Список записей под листом «По дням»: руководителю — все, остальным — те, что можно исправить.
  const listed = journal.form === "days" ? journal.rows.filter((row) => canManage || correctable.has(row.id)) : [];

  // Пришли по кнопке напоминания: открываем заполнение один раз и убираем
  // `?fill=1` из адреса, чтобы обновление страницы не открывало окно снова.
  useEffect(() => {
    if (!openFill) return;
    if (canFill && hasCriteria) startFill();
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- один раз при входе по ссылке
  }, []);
  // Файл месяца, который на экране: ответ — вложение, страница остаётся на месте.
  const download = (format: OwnJournalExportFormat) => window.location.assign(ownJournalExportPath(journal.id, format, journal.monthKey));
  const monthHref = (key: string) => (key === journal.currentMonthKey ? `/journals/own/${journal.id}` : `/journals/own/${journal.id}?month=${key}`);
  const navButton =
    "inline-flex size-10 items-center justify-center rounded-2xl bg-[var(--app-veil)] text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

  async function request(url: string, failed: string): Promise<boolean> {
    setBusy(true);
    try {
      const response = await fetch(url, { method: "DELETE" });
      if (response.status === 402) {
        setPaywall(true);
        return false;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || failed);
      }
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : failed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Копия журнала: та же структура и лист, без записей и расписания; открывается её конструктор. */
  async function copy() {
    if (!unlocked) {
      setPaywall(true);
      return;
    }
    setBusy(true);
    try {
      // Название копии не длиннее 200 знаков: лишнее срезаем у исходного названия.
      const name = t("copyName", { title: journal.title });
      const title = name.length > 200 ? t("copyName", { title: journal.title.slice(0, Math.max(1, journal.title.length - (name.length - 200))) }) : name;
      const response = await fetch("/api/journals/own", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, start: { mode: "journal", journalId: journal.id } }),
      });
      if (response.status === 402) {
        setPaywall(true);
        return;
      }
      const body = (await response.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!response.ok || !body?.id) throw new Error(body?.error || t("copyFailed"));
      toast.success(t("copied"));
      router.push(`/journals/own/${body.id}/edit`);
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : t("copyFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-own-journal-page={journal.id}>
      {/* Маркер печати журналов: лист уходит на бумагу альбомным, без кнопок кабинета. */}
      <span data-journal-print-root hidden />
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex items-center gap-1.5">
          <Link href={monthHref(shiftMonthKey(journal.monthKey, -1))} aria-label={t("prevMonth")} title={t("prevMonth")} className={navButton} data-own-journal-month="prev">
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
          <span className="min-w-[150px] text-center text-[15px] font-semibold text-[#0b1024]" data-own-journal-month-title>
            {monthTitle(journal.monthKey, locale)}
          </span>
          {isCurrent ? (
            <span aria-hidden className={`${navButton} opacity-35`}>
              <ChevronRight className="size-4" />
            </span>
          ) : (
            <Link href={monthHref(shiftMonthKey(journal.monthKey, 1))} aria-label={t("nextMonth")} title={t("nextMonth")} className={navButton} data-own-journal-month="next">
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canFill ? (
            <button
              type="button"
              disabled={!hasCriteria}
              title={hasCriteria ? undefined : t("nothingToFill")}
              onClick={startFill}
              className={OWN_BUTTON_PRIMARY}
              data-own-journal-fill-open={unlocked ? "open" : "locked"}
            >
              <NotebookPen className="size-4" aria-hidden />
              {t("fill")}
              {unlocked ? null : <OwnJournalPlanCaption className="!text-white/80" />}
            </button>
          ) : null}
          <button type="button" onClick={() => window.print()} className={OWN_BUTTON_SOFT} data-own-journal-print>
            <Printer className="size-4 text-[#5566f6]" aria-hidden />
            {t("print")}
          </button>
          <ResponsiveMenu
            title={tExport("download")}
            align="end"
            items={[
              { key: "xlsx", label: tExport("excel"), icon: <FileSpreadsheet className="size-4" aria-hidden />, onSelect: () => download("xlsx") },
              { key: "pdf", label: tExport("pdf"), icon: <FileText className="size-4" aria-hidden />, onSelect: () => download("pdf") },
            ]}
            trigger={
              <button type="button" className={OWN_BUTTON_SOFT} data-own-journal-download>
                <Download className="size-4 text-[#5566f6]" aria-hidden />
                {tExport("download")}
              </button>
            }
          />
          {canManage ? (
            unlocked ? (
              <Link href={`/journals/own/${journal.id}/edit`} className={OWN_BUTTON_SOFT} data-own-journal-edit="open">
                <PencilRuler className="size-4 text-[#5566f6]" aria-hidden />
                {t("edit")}
              </Link>
            ) : (
              <button type="button" onClick={() => setPaywall(true)} className={OWN_BUTTON_SOFT} data-own-journal-edit="locked">
                <PencilRuler className="size-4 text-[#5566f6]" aria-hidden />
                {t("edit")}
                <OwnJournalPlanCaption />
              </button>
            )
          ) : null}
          {canManage ? (
            <button
              type="button"
              onClick={() => (unlocked ? setQrOpen(true) : setPaywall(true))}
              aria-label={t("qr")}
              title={t("qr")}
              className={`${OWN_BUTTON_SOFT} !px-3`}
              data-own-journal-qr={unlocked ? "open" : "locked"}
            >
              <QrCode className="size-4 text-[#6f7282]" aria-hidden />
            </button>
          ) : null}
          {canManage ? (
            <button type="button" disabled={busy} onClick={() => void copy()} aria-label={t("copy")} title={t("copy")} className={`${OWN_BUTTON_SOFT} !px-3`} data-own-journal-copy={unlocked ? "open" : "locked"}>
              <Copy className="size-4 text-[#6f7282]" aria-hidden />
            </button>
          ) : null}
          {canManage ? (
            <button type="button" onClick={() => setArchiving(true)} aria-label={t("archive")} title={t("archive")} className={`${OWN_BUTTON_SOFT} !px-3`} data-own-journal-archive>
              <Archive className="size-4 text-[#6f7282]" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {unlocked ? null : (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#eef1ff] px-4 py-3 text-[13.5px] leading-[1.5] text-[#28348f] print:hidden" data-own-journal-readonly>
          <span className="min-w-0 flex-1">{t("readOnly")}</span>
          <Link href="/settings/subscription" className="font-semibold underline-offset-4 hover:underline">
            {t("choosePlan")}
          </Link>
        </div>
      )}
      {fillersGone ? (
        <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[13.5px] leading-[1.5] text-[#3c4053] print:hidden" data-own-journal-fillers-gone>
          {t("fillersGone")}
        </p>
      ) : null}
      {!hasCriteria ? (
        <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[13.5px] text-[#3c4053] print:hidden">{canManage ? t("noCriteriaManager") : t("noCriteria")}</p>
      ) : null}
      {unlocked && hasCriteria && isCurrent && schedule.today ? <OwnJournalTodayStrip today={schedule.today} canFill={canFill} onFill={startFill} /> : null}
      {hasCriteria && isCurrent ? (
        <OwnJournalSchedule
          journalId={journal.id}
          journalTitle={journal.title}
          rows={schedule.rows}
          form={schedule.form}
          clock={schedule.clock}
          canSchedule={schedule.canSchedule && unlocked}
          onLocked={() => setPaywall(true)}
        />
      ) : null}

      <div className="rounded-3xl bg-white p-3 md:p-5 print:rounded-none print:p-0">
        <OwnJournalSheet
          orgName={orgName}
          title={journal.title}
          frequency={journal.frequency}
          form={journal.form}
          groups={journal.groups}
          rows={journal.rows}
          grid={journal.grid}
          hasScore={journal.hasScore}
          hasNotes={journal.hasNotes}
          timeZone={timeZone}
          startedAt={`${journal.monthKey}-01`}
          finishedAt={isCurrent ? null : `${journal.monthKey}-${String(lastDay).padStart(2, "0")}`}
          blankRows={Math.max(2, 8 - journal.rows.length)}
          onDeleteRow={canManage && journal.form === "rows" ? setRemoving : undefined}
          onEditRow={journal.form === "rows" ? startEdit : undefined}
          correctable={correctable}
          entry={sheetEntry.entry}
          entryDay={journal.today}
        />
        {entryOnSheet ? (
          <div className="mt-3 hidden flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] leading-[1.5] text-[#6f7282] sm:flex print:!hidden" data-own-entry-hint>
            {sheetEntry.canRepeat ? (
              <button
                type="button"
                onClick={sheetEntry.fillRepeat}
                data-own-entry-repeat
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              >
                <History className="size-4 text-[#5566f6]" aria-hidden />
                {t("repeat")}
              </button>
            ) : null}
            {sheetEntry.message ? (
              <span role="alert" className="min-w-0 font-medium text-[#a13a32]" data-own-entry-error>
                {sheetEntry.message}
              </span>
            ) : (
              <span className="min-w-0">{t(journal.form === "days" ? "entryHintDays" : "entryHintRows")}</span>
            )}
          </div>
        ) : null}
      </div>
      {journal.form === "days" && journal.recordsInMonth > 0 ? (
        <p className="text-[12.5px] leading-[1.5] text-[#6f7282] print:hidden">{t("daysNote", { count: journal.recordsInMonth })}</p>
      ) : null}
      {listed.length > 0 ? (
        <div className="rounded-3xl bg-white p-4 md:p-5 print:hidden" data-own-journal-records>
          <h2 className="text-[15px] font-semibold text-[#0b1024]">{canManage ? t("records") : t("recordsMine")}</h2>
          <ul className="mt-2 space-y-1">
            {listed.map((row) => (
              <li key={row.id} data-own-journal-record={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-[var(--app-veil)] px-3 py-2 text-[13.5px] text-[#0b1024]">
                <span className="tabular-nums">{formatOwnJournalMoment(row.completedAt, timeZone)}</span>
                <span className="min-w-0 flex-1 truncate text-[#3c4053]">
                  {row.signer}
                  {row.edited ? (
                    <span className="ml-2 text-[12.5px] italic text-[#6f7282]" data-own-journal-record-edited>
                      {t("editedBy", { moment: formatOwnJournalMoment(row.edited.at, timeZone), name: row.edited.by || "—" })}
                    </span>
                  ) : null}
                </span>
                {row.violation ? <span className="font-medium text-[#a13a32]">{t("hasViolation")}</span> : null}
                {correctable.has(row.id) ? (
                  <button type="button" onClick={() => startEdit(row)} data-own-journal-record-edit={row.id} className="font-medium text-[#3848c7] underline-offset-4 hover:underline">
                    {t("editRecord")}
                  </button>
                ) : null}
                {canManage ? (
                  <button type="button" onClick={() => setRemoving(row)} className="font-medium text-[#a13a32] underline-offset-4 hover:underline">
                    {t("removeRecord")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {filling ? (
        <OwnJournalFillDialog
          journalId={journal.id}
          title={journal.title}
          initialAnswers={filling.answers}
          reason={filling.reason}
          repeat={journal.repeat}
          showScore={journal.hasScore}
          onClose={() => setFilling(null)}
          onLocked={() => {
            setFilling(null);
            setPaywall(true);
          }}
          onSaved={() => {
            setFilling(null);
            sheetEntry.reset();
            if (isCurrent) router.refresh();
            else router.push(`/journals/own/${journal.id}`);
          }}
        />
      ) : null}
      {editing ? (
        <OwnJournalFillDialog
          journalId={journal.id}
          title={journal.title}
          record={{ id: editing.id, moment: formatOwnJournalMoment(editing.completedAt, timeZone), signer: editing.signer }}
          showScore={journal.hasScore}
          onClose={() => setEditing(null)}
          onLocked={() => {
            setEditing(null);
            setPaywall(true);
          }}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
      <OwnJournalPaywallDialog open={paywall} onOpenChange={setPaywall} />
      {canManage ? (
        <OwnJournalQrDialog
          journalId={journal.id}
          title={journal.title}
          open={qrOpen}
          onOpenChange={setQrOpen}
          onLocked={() => {
            setQrOpen(false);
            setPaywall(true);
          }}
        />
      ) : null}

      <Dialog open={removing !== null} onOpenChange={(open) => (open || busy ? undefined : setRemoving(null))}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("removeTitle")}</DialogTitle>
            <DialogDescription>
              {removing ? t("removeHint", { moment: formatOwnJournalMoment(removing.completedAt, timeZone), name: removing.signer || "—" }) : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" disabled={busy} onClick={() => setRemoving(null)} className={OWN_BUTTON_SOFT}>
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              data-own-journal-record-remove
              className={DANGER_BUTTON}
              onClick={async () => {
                if (!removing) return;
                if (await request(`/api/journals/own/${journal.id}/records/${removing.id}`, t("removeFailed"))) {
                  toast.success(t("removed"));
                  setRemoving(null);
                  router.refresh();
                }
              }}
            >
              {t("removeRecord")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={archiving} onOpenChange={(open) => (open || busy ? undefined : setArchiving(false))}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("archiveTitle")}</DialogTitle>
            <DialogDescription>{t("archiveHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" disabled={busy} onClick={() => setArchiving(false)} className={OWN_BUTTON_SOFT}>
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              data-own-journal-archive-confirm
              className={DANGER_BUTTON}
              onClick={async () => {
                if (await request(`/api/journals/own/${journal.id}`, t("archiveFailed"))) {
                  toast.success(t("archived"));
                  router.push("/journals/own");
                  router.refresh();
                }
              }}
            >
              {t("archive")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
