"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarDays, Check, ClipboardList, FileSpreadsheet, PackageCheck, PencilRuler, Plus, Rows3, SprayCan, Thermometer } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import type { ChecklistDefinition } from "@/lib/custom-checklists";
import type { OwnJournalForm } from "@/lib/own-journals";
import { OWN_JOURNAL_PRESETS, ownJournalPreset, type OwnJournalPresetKey } from "@/lib/own-journal-presets";

/**
 * Входы в «Свои журналы» (2026-12-07): кнопка «Создать свой журнал», окно
 * тарифа и мастер создания. На бесплатном тарифе кнопка остаётся на месте с
 * подписью «Стандарт» и открывает окно тарифа — человек видит, что это есть
 * и что это платное.
 */
export type OwnJournalPoint = { id: string; name: string };

export const OWN_BUTTON_PRIMARY =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60";
export const OWN_BUTTON_SOFT =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60";
const FIELD_LABEL = "text-[13px] font-medium text-[#3c4053]";

type EntryState = "create" | "paywall" | null;

/** Состояние входа: `start()` открывает мастер или, без возможности тарифа, окно тарифа. */
export function useOwnJournalEntry(unlocked: boolean) {
  const [state, setState] = useState<EntryState>(null);
  return {
    state,
    start: () => setState(unlocked ? "create" : "paywall"),
    lock: () => setState("paywall"),
    close: () => setState(null),
  };
}

export function OwnJournalDialogs({
  state,
  onClose,
  onLocked,
  points,
  checklist,
  pointId,
}: {
  state: EntryState;
  onClose: () => void;
  /** Сервер ответил 402 (тариф сменился, пока страница была открыта). */
  onLocked: () => void;
  points: OwnJournalPoint[];
  checklist?: { id: string; title: string };
  /** Журнал создают с карточки точки — в мастере отмечена она одна. */
  pointId?: string | null;
}) {
  return (
    <>
      <OwnJournalPaywallDialog open={state === "paywall"} onOpenChange={(open) => (open ? undefined : onClose())} />
      {state === "create" ? <OwnJournalCreateDialog onClose={onClose} onLocked={onLocked} points={points} checklist={checklist} pointId={pointId} /> : null}
    </>
  );
}

/** Подпись тарифа у закрытого входа: обычный мелкий текст, без плашки. */
export function OwnJournalPlanCaption({ className = "" }: { className?: string }) {
  const t = useTranslations("ownJournals");
  return (
    <span data-own-journal-plan className={`text-[11.5px] font-medium text-[#6f7282] ${className}`}>
      {t("planCaption")}
    </span>
  );
}

export function OwnJournalCreateButton({
  unlocked,
  points,
  variant = "primary",
  label,
  checklist,
  className = "",
  icon,
}: {
  unlocked: boolean;
  points: OwnJournalPoint[];
  variant?: "primary" | "soft" | "link";
  label?: string;
  /** «Сделать журналом»: мастер начинает со структуры этого чек-листа. */
  checklist?: { id: string; title: string };
  className?: string;
  icon?: ReactNode;
}) {
  const t = useTranslations("ownJournals");
  const entry = useOwnJournalEntry(unlocked);
  const base =
    variant === "primary"
      ? OWN_BUTTON_PRIMARY
      : variant === "soft"
        ? OWN_BUTTON_SOFT
        : "inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#3848c7] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
  return (
    <>
      <button type="button" onClick={entry.start} data-own-journal-create={unlocked ? "open" : "locked"} className={`${base} ${className}`}>
        {icon ?? (variant === "link" ? null : <Plus className="size-4" aria-hidden />)}
        <span>{label ?? t("create")}</span>
        {unlocked ? null : (
          <OwnJournalPlanCaption className={variant === "primary" ? "!text-white/80" : ""} />
        )}
      </button>
      <OwnJournalDialogs state={entry.state} onClose={entry.close} onLocked={entry.lock} points={points} checklist={checklist} />
    </>
  );
}

export function OwnJournalPaywallDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("ownJournals.paywall");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]" data-own-journal-paywall>
        <DialogHeader>
          <span className="flex size-11 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <PencilRuler className="size-5" aria-hidden />
          </span>
          <DialogTitle className="text-[20px] leading-tight">{t("title")}</DialogTitle>
          <DialogDescription className="text-[14px] leading-[1.55]">{t("lead")}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2.5">
          {(["structure", "sheet", "logic", "score"] as const).map((key) => (
            <li key={key} className="flex gap-2.5 text-[14px] leading-[1.5] text-[#0b1024]">
              <Check className="mt-0.5 size-4 shrink-0 text-[#5566f6]" aria-hidden />
              <span>{t(`points.${key}`)}</span>
            </li>
          ))}
        </ul>
        <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[13px] leading-[1.5] text-[#3c4053]">{t("note")}</p>
        <DialogFooter>
          <button type="button" onClick={() => onOpenChange(false)} className={OWN_BUTTON_SOFT}>
            {t("later")}
          </button>
          <Link href="/settings/subscription" className={OWN_BUTTON_PRIMARY} data-own-journal-paywall-choose>
            {t("choose")}
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Start = { mode: "blank" } | { mode: "checklist"; templateId: string } | { mode: "definition"; definition: ChecklistDefinition };
type ChecklistOption = { id: string; title: string };
const PRESET_ICONS = { fridge: Thermometer, cleaning: SprayCan, receiving: PackageCheck } as const;

function FormSketch({ form }: { form: OwnJournalForm }) {
  // Схема листа: «rows» — шапка и строки записей, «days» — критерии слева и клетки дней.
  const line = "bg-[#c9cddd]";
  return form === "rows" ? (
    <span aria-hidden className="grid h-12 w-full grid-rows-4 gap-[3px]">
      <span className="rounded-[3px] bg-[#9aa3d6]" />
      <span className={`rounded-[3px] ${line}`} />
      <span className={`rounded-[3px] ${line}`} />
      <span className={`rounded-[3px] ${line}`} />
    </span>
  ) : (
    <span aria-hidden className="grid h-12 w-full grid-cols-[34%_repeat(8,1fr)] grid-rows-4 gap-[3px]">
      {Array.from({ length: 36 }, (_, index) => (
        <span key={index} className={`rounded-[2px] ${index < 9 ? "bg-[#9aa3d6]" : index % 9 === 0 ? "bg-[#b4bbdf]" : line}`} />
      ))}
    </span>
  );
}

function OwnJournalCreateDialog({
  onClose,
  onLocked,
  points,
  checklist,
  pointId,
}: {
  onClose: () => void;
  onLocked: () => void;
  points: OwnJournalPoint[];
  checklist?: { id: string; title: string };
  pointId?: string | null;
}) {
  const t = useTranslations("ownJournals.wizard");
  const tPresets = useTranslations("ownJournals.presets");
  const startPoint = pointId && points.some((point) => point.id === pointId) ? pointId : null;
  const router = useRouter();
  const [step, setStep] = useState<"start" | "details">(checklist ? "details" : "start");
  const [start, setStart] = useState<Start>(checklist ? { mode: "checklist", templateId: checklist.id } : { mode: "blank" });
  const [picking, setPicking] = useState<"checklist" | "file" | null>(null);
  const [checklists, setChecklists] = useState<ChecklistOption[] | null>(null);
  const [fileError, setFileError] = useState("");
  const [title, setTitle] = useState(checklist?.title ?? "");
  const [form, setForm] = useState<OwnJournalForm>("rows");
  const [frequency, setFrequency] = useState("");
  // Оценка в баллах: с чистого листа и из готового журнала выключена, чек-лист и файл приходят со своими весами.
  const [scoring, setScoring] = useState(!!checklist);
  /** Название, которое подставил готовый журнал: его можно заменить другим, набранное человеком — нет. */
  const presetTitle = useRef("");
  const [everywhere, setEverywhere] = useState(startPoint === null);
  const [chosen, setChosen] = useState<string[]>(startPoint ? [startPoint] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (picking !== "checklist" || checklists) return;
    let alive = true;
    fetch("/api/checklists/templates")
      .then((response) => (response.ok ? response.json() : { templates: [] }))
      .then((body: { templates?: ChecklistOption[] }) => {
        if (alive) setChecklists((body.templates ?? []).map((item) => ({ id: item.id, title: item.title })));
      })
      .catch(() => {
        if (alive) setChecklists([]);
      });
    return () => {
      alive = false;
    };
  }, [picking, checklists]);

  async function readFile(file: File) {
    setFileError("");
    try {
      if (file.size > 2_000_000) throw new Error(t("fileTooBig"));
      const transfer = await import("@/lib/custom-checklist-transfer");
      const definition = await transfer.parseChecklistXlsx(await file.arrayBuffer(), () => crypto.randomUUID());
      setStart({ mode: "definition", definition });
      setScoring(true);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 200));
      setStep("details");
    } catch (reason) {
      setFileError(reason instanceof Error && reason.message ? reason.message : t("fileFailed"));
    }
  }

  function startFromPreset(key: OwnJournalPresetKey) {
    const preset = ownJournalPreset(
      key,
      () => crypto.randomUUID(),
      (name) => tPresets(`${key}.${name}` as Parameters<typeof tPresets>[0]),
    );
    setStart({ mode: "definition", definition: preset.definition });
    setScoring(false);
    if (!title.trim() || title === presetTitle.current) setTitle(preset.title);
    presetTitle.current = preset.title;
    setForm(preset.form);
    setFrequency(preset.frequency);
    setStep("details");
  }

  async function downloadSample() {
    const transfer = await import("@/lib/custom-checklist-transfer");
    const blob = new Blob([await transfer.checklistXlsxSample()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "journal-sample.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function submit() {
    const name = title.trim();
    if (!name) {
      setError(t("nameRequired"));
      return;
    }
    if (points.length > 0 && !everywhere && chosen.length === 0) {
      setError(t("pointRequired"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/journals/own", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: name,
          sheet: { form, frequency: frequency.trim(), buildingIds: points.length > 0 && !everywhere ? chosen : [], scoring },
          start: start.mode === "blank" ? { mode: "blank", sectionTitle: t("firstSection"), questionTitle: t("firstCriterion") } : start,
        }),
      });
      const body = (await response.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (response.status === 402) {
        onLocked();
        return;
      }
      if (!response.ok || !body?.id) throw new Error(body?.error || t("failed"));
      toast.success(t("created"));
      router.push(`/journals/own/${body.id}/edit`);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : t("failed"));
      setBusy(false);
    }
  }

  const tile =
    "flex w-full items-start gap-3 rounded-2xl bg-[var(--app-veil)] p-4 text-left transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
  const tileIcon = "flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white text-[#3848c7]";

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent className="sm:max-w-[600px]" data-own-journal-wizard={step}>
        <DialogHeader>
          <DialogTitle className="text-[20px] leading-tight">{t("title")}</DialogTitle>
          <DialogDescription className="text-[14px] leading-[1.55]">{step === "start" ? t("startLead") : t("detailsLead")}</DialogDescription>
        </DialogHeader>

        {step === "start" ? (
          <div className="space-y-2.5">
            <button
              type="button"
              className={tile}
              data-own-journal-start="blank"
              onClick={() => {
                setStart({ mode: "blank" });
                setScoring(false);
                // Название, вид листа и периодичность готового журнала чистому листу не нужны.
                if (presetTitle.current && title === presetTitle.current) {
                  setTitle("");
                  setForm("rows");
                  setFrequency("");
                }
                presetTitle.current = "";
                setStep("details");
              }}
            >
              <span className={tileIcon}>
                <PencilRuler className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block text-[15px] font-semibold text-[#0b1024]">{t("blank.title")}</span>
                <span className="mt-0.5 block text-[13px] leading-[1.5] text-[#6f7282]">{t("blank.hint")}</span>
              </span>
            </button>

            <div className="space-y-1.5 pt-1" data-own-journal-presets>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6f7282]">{tPresets("groupTitle")}</p>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {OWN_JOURNAL_PRESETS.map((key) => {
                  const Icon = PRESET_ICONS[key];
                  return (
                    <button key={key} type="button" data-own-journal-preset={key} onClick={() => startFromPreset(key)} className={`${tile} flex-col gap-2 p-3.5`}>
                      <span className={tileIcon}>
                        <Icon className="size-5" aria-hidden />
                      </span>
                      <span>
                        <span className="block text-[14px] font-semibold leading-tight text-[#0b1024]">{tPresets(`${key}.name`)}</span>
                        <span className="mt-1 block text-[12.5px] leading-[1.45] text-[#6f7282]">{tPresets(`${key}.hint`)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button type="button" className={tile} data-own-journal-start="checklist" aria-expanded={picking === "checklist"} onClick={() => setPicking(picking === "checklist" ? null : "checklist")}>
              <span className={tileIcon}>
                <ClipboardList className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block text-[15px] font-semibold text-[#0b1024]">{t("checklist.title")}</span>
                <span className="mt-0.5 block text-[13px] leading-[1.5] text-[#6f7282]">{t("checklist.hint")}</span>
              </span>
            </button>
            {picking === "checklist" ? (
              <div className="rounded-2xl bg-[var(--app-veil)] p-3">
                {checklists === null ? (
                  <p className="px-1 py-2 text-[13px] text-[#6f7282]">{t("checklist.loading")}</p>
                ) : checklists.length === 0 ? (
                  <p className="px-1 py-2 text-[13px] text-[#6f7282]">{t("checklist.empty")}</p>
                ) : (
                  <ul className="max-h-56 space-y-1 overflow-y-auto">
                    {checklists.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setStart({ mode: "checklist", templateId: item.id });
                            setScoring(true);
                            if (!title.trim()) setTitle(item.title);
                            setStep("details");
                          }}
                          className="w-full rounded-xl px-3 py-2 text-left text-[14px] text-[#0b1024] transition-colors duration-150 hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                        >
                          {item.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            <button type="button" className={tile} data-own-journal-start="file" aria-expanded={picking === "file"} onClick={() => setPicking(picking === "file" ? null : "file")}>
              <span className={tileIcon}>
                <FileSpreadsheet className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block text-[15px] font-semibold text-[#0b1024]">{t("file.title")}</span>
                <span className="mt-0.5 block text-[13px] leading-[1.5] text-[#6f7282]">{t("file.hint")}</span>
              </span>
            </button>
            {picking === "file" ? (
              <div className="space-y-2 rounded-2xl bg-[var(--app-veil)] p-3">
                <Input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx"
                  aria-label={t("file.choose")}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void readFile(file);
                  }}
                />
                <button type="button" onClick={() => void downloadSample()} className="text-[13px] font-medium text-[#3848c7] underline-offset-4 hover:underline">
                  {t("file.sample")}
                </button>
                {fileError ? (
                  <p role="alert" className="text-[13px] text-[#a13a32]">
                    {fileError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>{t("name")}</span>
              <Input
                autoFocus
                value={title}
                maxLength={200}
                placeholder={t("namePlaceholder")}
                data-own-journal-name
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void submit();
                }}
              />
            </label>

            <fieldset className="space-y-1.5">
              <legend className={FIELD_LABEL}>{t("form")}</legend>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {(["rows", "days"] as const).map((key) => {
                  const active = form === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-own-journal-form={key}
                      onClick={() => setForm(key)}
                      className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
                        active ? "border-[#5566f6] bg-[#f5f6ff]" : "border-transparent bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]"
                      }`}
                    >
                      <FormSketch form={key} />
                      <span className="flex items-center gap-2 text-[14px] font-semibold text-[#0b1024]">
                        {key === "rows" ? <Rows3 className="size-4 text-[#5566f6]" aria-hidden /> : <CalendarDays className="size-4 text-[#5566f6]" aria-hidden />}
                        {t(`forms.${key}.title`)}
                      </span>
                      <span className="text-[12.5px] leading-[1.45] text-[#6f7282]">{t(`forms.${key}.hint`)}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="space-y-1.5">
              <label className="block space-y-1.5">
                <span className={FIELD_LABEL}>{t("frequency")}</span>
                <Input value={frequency} maxLength={200} placeholder={t("frequencyPlaceholder")} onChange={(event) => setFrequency(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(["daily", "shift", "weekly"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFrequency(t(`frequencies.${key}`))}
                    className="rounded-full bg-[var(--app-veil)] px-3 py-1 text-[12.5px] text-[#3c4053] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                  >
                    {t(`frequencies.${key}`)}
                  </button>
                ))}
              </div>
            </div>

            {points.length > 0 ? (
              <fieldset className="space-y-2">
                <legend className={FIELD_LABEL}>{t("where")}</legend>
                <label className="flex items-center gap-2 text-[14px] text-[#0b1024]">
                  <Checkbox checked={everywhere} onCheckedChange={(checked) => setEverywhere(checked === true)} />
                  {t("everywhere")}
                </label>
                {everywhere ? null : (
                  <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {points.map((point) => (
                      <li key={point.id}>
                        <label className="flex items-center gap-2 text-[14px] text-[#0b1024]">
                          <Checkbox
                            checked={chosen.includes(point.id)}
                            onCheckedChange={(checked) =>
                              setChosen((current) => (checked === true ? [...new Set([...current, point.id])] : current.filter((id) => id !== point.id)))
                            }
                          />
                          <span className="min-w-0 truncate">{point.name}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </fieldset>
            ) : null}

            {error ? (
              <p role="alert" className="text-[13px] text-[#a13a32]">
                {error}
              </p>
            ) : null}
          </div>
        )}

        {step === "details" ? (
          <DialogFooter>
            {checklist ? null : (
              <button type="button" disabled={busy} onClick={() => setStep("start")} className={OWN_BUTTON_SOFT}>
                {t("back")}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void submit()} className={OWN_BUTTON_PRIMARY} data-own-journal-submit>
              {busy ? t("creating") : t("submit")}
            </button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
