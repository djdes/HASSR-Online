"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HEALTH_CONFIRMATIONS, type HealthConfirmationKey } from "@/lib/health-qr";
import { hygieneV2View } from "@/lib/hygiene-v2";
import { pastDayOpen, shiftDayKey, type PastDaysPolicy } from "@/lib/journal-entry-scope";

type Person = { id: string; name: string; position: string | null };

export type HygienePastDayTarget = { employeeId: string; dateKey: string } | null;

type Draft = {
  employeeId: string;
  dateKey: string;
  confirmations: Record<HealthConfirmationKey, boolean>;
  result: "" | "admitted" | "suspended";
  verifierId: string;
  time: string;
};

const SELECT_CLASS =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/**
 * Гигиена, форма Приложения №1: правка записи прошлого дня руководителем
 * при включённой «Правке прошлых дней» спецрежима. На сайте эта форма
 * только для чтения — подписи сотрудника и допуск ответственного ставятся
 * по QR и только «сегодня»; здесь их можно исправить за дни в окне.
 */
export function HygieneV2PastDayDialog(props: {
  documentId: string;
  open: boolean;
  target: HygienePastDayTarget;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  employees: Person[];
  entries: ReadonlyArray<{ employeeId: string; dateKey: string; data: unknown }>;
  dateKeys: ReadonlyArray<string>;
  pastDays: PastDaysPolicy | null;
  todayKey: string;
}) {
  const t = useTranslations("hygiene.pastEdit");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const openDays = props.dateKeys.filter((dateKey) => pastDayOpen(props.pastDays, dateKey, props.todayKey));
  const maxDay = openDays.length > 0 ? openDays[openDays.length - 1] : shiftDayKey(props.todayKey, -1);
  const minDay = openDays.length > 0 ? openDays[0] : maxDay;

  function seed(employeeId: string, dateKey: string): Draft {
    const entry = props.entries.find((item) => item.employeeId === employeeId && item.dateKey === dateKey);
    const view = hygieneV2View(entry?.data);
    const verification =
      entry?.data && typeof entry.data === "object" ? (entry.data as { verification?: { byUserId?: unknown; at?: unknown } }).verification : undefined;
    return {
      employeeId,
      dateKey,
      confirmations: {
        temperature: view.declared ? view.signatures.temperature !== false : true,
        infection: view.declared ? view.signatures.infection !== false : true,
        respiratorySkin: view.declared ? view.signatures.respiratorySkin !== false : true,
      },
      result: view.result?.result ?? "",
      verifierId: typeof verification?.byUserId === "string" ? verification.byUserId : "",
      time: (typeof verification?.at === "string" && /^\d{2}:\d{2}$/.test(verification.at) ? verification.at : null) ??
        (view.declaredAt && /^\d{2}:\d{2}$/.test(view.declaredAt) ? view.declaredAt : "08:00"),
    };
  }

  // Окно открыли — засеваем черновик выбранной строкой (или пустым).
  const seedKey = props.open ? `${props.target?.employeeId ?? ""}|${props.target?.dateKey ?? ""}` : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (seedKey) setDraft(seed(props.target?.employeeId ?? "", props.target?.dateKey ?? maxDay));
  }

  function change(patch: Partial<Draft>) {
    setDraft((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      // Другой сотрудник или день — подставляем его запись.
      if ((patch.employeeId !== undefined || patch.dateKey !== undefined) && next.employeeId && next.dateKey) {
        return seed(next.employeeId, next.dateKey);
      }
      return next;
    });
  }

  async function save() {
    if (!draft) return;
    if (!draft.employeeId || !pastDayOpen(props.pastDays, draft.dateKey, props.todayKey)) {
      toast.error(t("pickEmployee"));
      return;
    }
    const verifier = props.employees.find((person) => person.id === draft.verifierId);
    if (draft.result && !verifier) {
      toast.error(t("verifierRequired"));
      return;
    }
    const entry = props.entries.find((item) => item.employeeId === draft.employeeId && item.dateKey === draft.dateKey);
    const base =
      entry?.data && typeof entry.data === "object" && !Array.isArray(entry.data) ? { ...(entry.data as Record<string, unknown>) } : {};
    delete base._autoSeeded;
    delete base.verification;
    const allClear = HEALTH_CONFIRMATIONS.every((item) => draft.confirmations[item.key]);
    const data: Record<string, unknown> = {
      ...base,
      confirmations: { ...draft.confirmations },
      confirmedAt: draft.time,
      source: "manual",
      temperatureAbove37: !draft.confirmations.temperature,
      status: draft.result ? (draft.result === "admitted" ? "healthy" : "suspended") : allClear ? "healthy" : "suspended",
      ...(draft.result && verifier
        ? {
            verification: {
              result: draft.result,
              byUserId: verifier.id,
              byName: verifier.name,
              byTitle: verifier.position || null,
              at: draft.time,
              method: "session",
            },
          }
        : {}),
    };
    setSaving(true);
    try {
      const response = await fetch(`/api/journal-documents/${props.documentId}/entries`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: draft.employeeId, date: draft.dateKey, data }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : t("saveFailed"));
      }
      toast.success(t("saved"));
      props.onOpenChange(false);
      props.onSaved();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const labels: Record<HealthConfirmationKey, string> = {
    temperature: t("temperature"),
    infection: t("infection"),
    respiratorySkin: t("respiratorySkin"),
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[560px] rounded-3xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
        {draft ? (
          <div className="space-y-4" data-testid="hygiene-past-day-dialog">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr]">
              <div className="space-y-1.5">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("employee")}</Label>
                <select className={SELECT_CLASS} value={draft.employeeId} onChange={(event) => change({ employeeId: event.target.value })}>
                  <option value="">—</option>
                  {props.employees.map((person) => (
                    <option key={person.id} value={person.id}>{person.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("date")}</Label>
                <Input
                  type="date"
                  className="h-10 rounded-xl border-[#dcdfed]"
                  min={minDay}
                  max={maxDay}
                  value={draft.dateKey}
                  onChange={(event) => change({ dateKey: event.target.value })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("signatures")}</Label>
              {HEALTH_CONFIRMATIONS.map((item) => (
                <label key={item.key} className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-3.5 py-2.5 text-[13.5px] text-[#0b1024]">
                  <Checkbox
                    checked={draft.confirmations[item.key]}
                    onCheckedChange={(value) => change({ confirmations: { ...draft.confirmations, [item.key]: value === true } })}
                    className="mt-0.5 size-5"
                  />
                  <span>{labels[item.key]}</span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("result")}</Label>
                <select className={SELECT_CLASS} value={draft.result} onChange={(event) => change({ result: event.target.value as Draft["result"] })}>
                  <option value="">{t("resultNone")}</option>
                  <option value="admitted">{t("admitted")}</option>
                  <option value="suspended">{t("suspended")}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("time")}</Label>
                <Input type="time" className="h-10 rounded-xl border-[#dcdfed]" value={draft.time} onChange={(event) => change({ time: event.target.value })} />
              </div>
            </div>
            {draft.result ? (
              <div className="space-y-1.5">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("verifier")}</Label>
                <select className={SELECT_CLASS} value={draft.verifierId} onChange={(event) => change({ verifierId: event.target.value })}>
                  <option value="">{t("verifierNone")}</option>
                  {props.employees.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.position ? `${person.name}, ${person.position}` : person.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="rounded-xl" onClick={() => props.onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button type="button" className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]" disabled={saving || !draft} onClick={() => void save()}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
