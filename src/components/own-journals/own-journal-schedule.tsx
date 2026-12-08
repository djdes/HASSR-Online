"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowRight, BellRing, CalendarClock, CheckCircle2, Pause, Pencil, Play, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ChecklistAssignmentFrequency, ChecklistAssignmentTarget, ChecklistPeriodStatus, LocalClock } from "@/lib/checklist-assignments";
import type { JournalToday } from "@/lib/own-journal-schedule";
import { AssignmentDialog, type AssignmentDraft, type DialogPerson } from "@/components/checklists/assignment-dialog";
import { useChecklistFormat } from "@/components/checklists/checklist-format";
import { CL_BUTTON_DANGER, Pill } from "@/components/checklists/checklist-page-ui";
import { OWN_BUTTON_SOFT } from "./own-journal-entry";

/**
 * Расписание своего журнала (2026-12-08): кто заполняет, как часто и до
 * какого часа. Строка расписания — назначение на шаблон-журнал: по нему
 * приходит напоминание в Telegram, а запись закрывает период. Настраивает
 * руководитель (`admin.full`); остальные видят расписание без кнопок.
 */
export type OwnJournalScheduleRow = {
  id: string;
  targetKind: ChecklistAssignmentTarget;
  targetId: string;
  targetName: string | null;
  recipients: number;
  frequency: ChecklistAssignmentFrequency;
  onceDate: string | null;
  weekday: number | null;
  monthDay: number | null;
  dueTime: string;
  verifierUserId: string | null;
  verifierName: string | null;
  remindTelegram: boolean;
  active: boolean;
  status: ChecklistPeriodStatus;
  nextDayKey: string | null;
};

export type OwnJournalScheduleForm = {
  buildings: { id: string; name: string }[];
  positions: { id: string; name: string }[];
  people: DialogPerson[];
};

const ICON_BUTTON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-50";
/** The strip's own action: the page already has the primary «Заполнить» in the toolbar. */
const STRIP_BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-[14px] font-semibold transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/** Полоса «сегодня»: чего ждут от человека по этому журналу. */
export function OwnJournalTodayStrip({ today, canFill, onFill }: { today: JournalToday; canFill: boolean; onFill: () => void }) {
  const t = useTranslations("ownJournals.schedule");
  const waiting = today.status !== "done";
  const tone =
    today.status === "overdue" ? "bg-[#fff4f2] text-[#a13a32]" : today.status === "done" ? "bg-[#ecfdf5] text-[#136b2a]" : "bg-[#eef1ff] text-[#3848c7]";
  const Icon = today.status === "overdue" ? ShieldAlert : today.status === "done" ? CheckCircle2 : CalendarClock;
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-[14px] leading-[1.45] print:hidden ${tone}`} data-own-journal-today={today.status}>
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 font-medium">{t(`today.${today.status}`, { time: today.dueTime })}</span>
      {waiting && canFill ? (
        <button type="button" onClick={onFill} className={STRIP_BUTTON} data-own-journal-today-fill>
          {t("fillNow")}
          <ArrowRight className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export function OwnJournalSchedule({
  journalId,
  journalTitle,
  rows,
  form,
  clock,
  canSchedule,
  onLocked,
}: {
  journalId: string;
  journalTitle: string;
  rows: OwnJournalScheduleRow[];
  form: OwnJournalScheduleForm;
  clock: LocalClock;
  /** Руководитель (`admin.full`) на тарифе с возможностью «Свои журналы». */
  canSchedule: boolean;
  /** Сервер ответил 402 — открыть окно тарифа. */
  onLocked: () => void;
}) {
  const t = useTranslations("ownJournals.schedule");
  const d = useTranslations("ownJournals.schedule.dialog");
  const common = useTranslations("checklistPages.common");
  const format = useChecklistFormat();
  const router = useRouter();
  const [editing, setEditing] = useState<AssignmentDraft | null>(null);
  const [removing, setRemoving] = useState<OwnJournalScheduleRow | null>(null);
  const [busy, setBusy] = useState(false);

  if (rows.length === 0 && !canSchedule) return null;

  const fresh = (): AssignmentDraft => ({
    templateId: journalId,
    targetKind: null,
    targetId: null,
    frequency: "daily",
    onceDate: clock.dayKey,
    weekday: 1,
    monthDay: 1,
    dueTime: "10:00",
    verifierUserId: null,
    remindTelegram: true,
  });
  const draftOf = (row: OwnJournalScheduleRow): AssignmentDraft => ({
    id: row.id,
    templateId: journalId,
    targetKind: row.targetKind,
    targetId: row.targetId,
    frequency: row.frequency,
    onceDate: row.onceDate ?? clock.dayKey,
    weekday: row.weekday ?? 1,
    monthDay: row.monthDay ?? 1,
    dueTime: row.dueTime,
    verifierUserId: row.verifierUserId,
    remindTelegram: row.remindTelegram,
  });

  async function change(row: OwnJournalScheduleRow, init: RequestInit, done: string) {
    setBusy(true);
    try {
      const response = await fetch(`/api/checklists/assignments/${row.id}`, init);
      if (response.status === 402) {
        onLocked();
        return false;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || t("actionFailed"));
      }
      toast.success(done);
      router.refresh();
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : t("actionFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const statusPill = (row: OwnJournalScheduleRow) => {
    if (!row.active) return <Pill tone="muted"><Pause className="size-3.5" />{common("status.paused")}</Pill>;
    switch (row.status) {
      case "done":
        return <Pill tone="ok"><CheckCircle2 className="size-3.5" />{t("status.done")}</Pill>;
      case "overdue":
        return <Pill tone="danger"><ShieldAlert className="size-3.5" />{common("status.overdue")}</Pill>;
      case "pending":
        return <Pill tone="indigo">{common("status.pendingUntil", { time: row.dueTime })}</Pill>;
      default:
        return <Pill tone="muted">{row.nextDayKey ? common("status.offNext", { date: format.day(row.nextDayKey) }) : common("status.off")}</Pill>;
    }
  };

  return (
    <section className="rounded-3xl bg-white p-4 md:p-5 print:hidden" data-own-journal-schedule>
      <div className="flex flex-wrap items-center gap-3">
        <CalendarClock className="size-[18px] shrink-0 text-[#5566f6]" aria-hidden />
        <h2 className="min-w-0 flex-1 text-[15px] font-semibold text-[#0b1024]">{t("title")}</h2>
        {canSchedule && rows.length > 0 ? (
          <button type="button" onClick={() => setEditing(fresh())} className={OWN_BUTTON_SOFT} data-own-journal-schedule-add>
            <Plus className="size-4 text-[#5566f6]" aria-hidden />
            {t("add")}
          </button>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-own-journal-schedule-empty>
          <p className="min-w-0 flex-1 basis-[240px] text-[13.5px] leading-[1.5] text-[#6f7282]">{t("empty")}</p>
          <button type="button" onClick={() => setEditing(fresh())} className={OWN_BUTTON_SOFT} data-own-journal-schedule-add>
            <BellRing className="size-4" aria-hidden />
            {t("setUp")}
          </button>
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[var(--app-veil)] px-3.5 py-3" data-own-journal-schedule-row={row.id} data-status={row.active ? row.status : "paused"}>
              <div className="min-w-0 flex-1 basis-[240px]">
                <div className="text-[14px] font-medium text-[#0b1024]">{format.schedule(row)}</div>
                <div className="mt-0.5 text-[12.5px] leading-[1.45] text-[#6f7282]">
                  {row.targetName ?? t("targetMissing")}
                  {" · "}
                  {common("people", { count: row.recipients })}
                  {row.verifierName ? ` · ${t("reportTo", { name: row.verifierName })}` : ""}
                  {row.remindTelegram ? "" : ` · ${t("noReminder")}`}
                </div>
              </div>
              {statusPill(row)}
              {canSchedule ? (
                <div className="flex items-center gap-0.5">
                  <button type="button" disabled={busy} onClick={() => setEditing(draftOf(row))} aria-label={t("change")} title={t("change")} className={ICON_BUTTON} data-own-journal-schedule-edit>
                    <Pencil className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void change(
                        row,
                        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active: !row.active }) },
                        row.active ? t("paused") : t("resumed"),
                      )
                    }
                    aria-label={row.active ? t("pause") : t("resume")}
                    title={row.active ? t("pause") : t("resume")}
                    className={ICON_BUTTON}
                    data-own-journal-schedule-toggle
                  >
                    {row.active ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setRemoving(row)} aria-label={t("remove")} title={t("remove")} className={ICON_BUTTON} data-own-journal-schedule-remove>
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <AssignmentDialog
          initial={editing}
          journal={{
            title: journalTitle,
            labels: {
              title: d("title"),
              editTitle: d("editTitle"),
              subtitle: d("subtitle", { journal: journalTitle }),
              targetTitle: d("target"),
              verifierTitle: d("report"),
              verifierHint: d("reportHint"),
              verifierPlaceholder: d("reportPlaceholder"),
              verifierNone: d("reportNone"),
              remindExplain: (time) => d("remindExplain", { time }),
              chooseTarget: d("chooseTarget"),
              noAccess: (count, names) => d("noAccess", { count, names }),
              assign: d("save"),
              created: (count) => d("created", { count }),
            },
          }}
          templates={[{ id: journalId, title: journalTitle }]}
          buildings={form.buildings}
          positions={form.positions}
          people={form.people}
          today={clock}
          onClose={() => setEditing(null)}
          onLocked={onLocked}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}

      <Dialog open={removing !== null} onOpenChange={(open) => (open || busy ? undefined : setRemoving(null))}>
        <DialogContent className="rounded-3xl sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("removeTitle")}</DialogTitle>
            <DialogDescription>{t("removeHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" className={OWN_BUTTON_SOFT} disabled={busy} onClick={() => setRemoving(null)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className={CL_BUTTON_DANGER}
              disabled={busy}
              data-own-journal-schedule-remove-confirm
              onClick={async () => {
                if (removing && (await change(removing, { method: "DELETE" }, t("removed")))) setRemoving(null);
              }}
            >
              {t("remove")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
