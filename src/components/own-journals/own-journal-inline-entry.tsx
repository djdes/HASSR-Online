"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PanelTopOpen } from "lucide-react";
import {
  allChecklistQuestions,
  checklistDefinitionSchema,
  visibleChecklistQuestions,
  type ChecklistAnswers,
  type ChecklistDefinition,
  type ChecklistQuestion,
} from "@/lib/custom-checklists";
import {
  inlineControl,
  inlinePlan,
  inlineRawOf,
  inlineViolation,
  parseInlineValue,
  type InlineDialogReason,
  type InlinePlan,
  type InlineRaw,
} from "@/lib/own-journal-inline";

/**
 * Новая запись прямо на листе (2026-12-08): состояние строки ввода и её клетки.
 * Сохранение идёт тем же путём, что из окна (черновик человека → завершение),
 * поэтому проверки, расписание и сообщение о нарушении одни и те же. То, что в
 * клетку не помещается (фото, комментарий по логике), доделывают в окне — оно
 * открывается с уже набранным.
 */
export type SheetEntryStart = { answers: ChecklistAnswers; reason: InlineDialogReason | null };

export type SheetEntry = {
  questions: ReadonlyMap<string, ChecklistQuestion>;
  raw: Readonly<Record<string, InlineRaw>>;
  errors: Readonly<Record<string, string>>;
  /** Критерии, которые сейчас видны (условие показа выполнено). */
  visible: ReadonlySet<string>;
  /** Значение нарушает норму — клетка подсвечена до сохранения. */
  violations: ReadonlySet<string>;
  /** Критерий без ввода в клетке уже заполнен («как в прошлый раз» или в окне). */
  filled: ReadonlySet<string>;
  busy: boolean;
  change: (id: string, raw: InlineRaw) => void;
  save: () => void;
  openDialog: () => void;
};

const CONTROL = "[data-own-entry-control]";

/** Фокус в клетку критерия; `null` — в первую клетку строки. */
function focusEntry(id: string | null) {
  const selector = id === null ? CONTROL : `[data-own-entry-cell="${CSS.escape(id)}"] ${CONTROL}`;
  requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
}

export function useSheetEntry({
  journalId,
  definition,
  repeat,
  onSaved,
  onLocked,
  onDialog,
}: {
  journalId: string;
  /** null — ввода на листе нет (чужой месяц, нет права или возможности тарифа). */
  definition: ChecklistDefinition | null;
  /** Ответы прошлой записи для «как в прошлый раз»; null — прошлой записи нет. */
  repeat: ChecklistAnswers | null;
  onSaved: () => void;
  onLocked: () => void;
  onDialog: (start: SheetEntryStart) => void;
}) {
  const t = useTranslations("ownJournals.entry");
  const tFill = useTranslations("ownJournals.fill");
  const questions = useMemo(
    () => new Map((definition ? allChecklistQuestions(definition) : []).map((question) => [question.id, question])),
    [definition],
  );
  const [raw, setRaw] = useState<Record<string, InlineRaw>>({});
  const [extra, setExtra] = useState<ChecklistAnswers>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Пока запись сохраняется, клетки выключены и фокус не примут: куда его
  // поставить, запоминаем и ставим, когда строка снова включена.
  const pendingFocus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (busy || pendingFocus.current === undefined) return;
    const target = pendingFocus.current;
    pendingFocus.current = undefined;
    focusEntry(target);
  }, [busy]);

  const typed = useMemo(() => {
    const answers: ChecklistAnswers = { ...extra };
    const invalid: string[] = [];
    for (const [id, value] of Object.entries(raw)) {
      const question = questions.get(id);
      if (!question) continue;
      const parsed = parseInlineValue(question, value);
      if (parsed.invalid) invalid.push(id);
      else if (parsed.answer !== undefined) answers[id] = parsed.answer;
    }
    return { answers, invalid };
  }, [raw, extra, questions]);

  const visible = useMemo(
    () => new Set(definition ? visibleChecklistQuestions(definition, typed.answers).map((question) => question.id) : []),
    [definition, typed],
  );
  const violations = useMemo(
    () => new Set([...visible].filter((id) => inlineViolation(questions.get(id)!, typed.answers[id]))),
    [visible, questions, typed],
  );
  const filled = useMemo(() => new Set(Object.keys(extra)), [extra]);

  const change = useCallback((id: string, value: InlineRaw) => {
    setRaw((previous) => ({ ...previous, [id]: value }));
    setErrors((previous) => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setRaw({});
    setExtra({});
    setErrors({});
  }, []);

  /**
   * true — можно сохранять; иначе ошибки уже показаны в клетках или открыто окно.
   * `saving` — строка сейчас выключена: фокус в клетку с ошибкой встанет после.
   */
  function act(plan: InlinePlan, answers: ChecklistAnswers, saving = false): boolean {
    if (plan.kind === "save") return true;
    if (plan.kind === "errors") {
      setErrors(plan.errors);
      const target = Object.keys(plan.errors)[0];
      if (saving) pendingFocus.current = target;
      else focusEntry(target);
      return false;
    }
    onDialog({ answers, reason: plan.reason });
    return false;
  }

  async function save() {
    if (!definition || busy) return;
    if (typed.invalid.length > 0) {
      setErrors(Object.fromEntries(typed.invalid.map((id) => [id, t("notNumber")])));
      focusEntry(typed.invalid[0]);
      return;
    }
    // Скрытые условием ответы запись не хранит — не отправляем их вовсе.
    const answers: ChecklistAnswers = Object.fromEntries(Object.entries(typed.answers).filter(([id]) => visible.has(id)));
    if (Object.keys(answers).length === 0) {
      toast.error(t("empty"));
      focusEntry(null);
      return;
    }
    if (!act(inlinePlan(definition, answers), answers)) return;
    setBusy(true);
    try {
      const started = await fetch("/api/checklists/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: journalId }),
      });
      const startedBody = (await started.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (started.status === 402) {
        onLocked();
        return;
      }
      if (!started.ok || !startedBody?.id) throw new Error(startedBody?.error || tFill("startFailed"));
      const loaded = await fetch(`/api/checklists/inspections/${startedBody.id}`, { cache: "no-store" });
      const loadedBody = (await loaded.json().catch(() => null)) as { inspection?: { snapshot: unknown; updatedAt: string }; error?: string } | null;
      const snapshot = checklistDefinitionSchema.safeParse(loadedBody?.inspection?.snapshot);
      if (!loaded.ok || !loadedBody?.inspection || !snapshot.success) throw new Error(loadedBody?.error || tFill("startFailed"));
      // Структуру могли изменить, пока страница была открыта: сверяемся со снимком записи.
      const known = new Set(allChecklistQuestions(snapshot.data).map((question) => question.id));
      const current: ChecklistAnswers = Object.fromEntries(Object.entries(answers).filter(([id]) => known.has(id)));
      if (!act(inlinePlan(snapshot.data, current), current, true)) return;
      const response = await fetch(`/api/checklists/inspections/${startedBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: current, evidence: {}, complete: true, updatedAt: loadedBody.inspection.updatedAt }),
      });
      const data = (await response.json().catch(() => null)) as
        | { result?: { violations?: unknown[] }; error?: string; errors?: Record<string, string> }
        | null;
      if (response.status === 402) {
        onLocked();
        return;
      }
      if (!response.ok) {
        const cells = Object.fromEntries(
          Object.entries(data?.errors ?? {}).filter(([id]) => {
            const question = questions.get(id);
            return !!question && inlineControl(question) !== null;
          }),
        );
        if (Object.keys(cells).length > 0) {
          setErrors(cells);
          pendingFocus.current = Object.keys(cells)[0];
        }
        throw new Error(data?.error || tFill("saveFailed"));
      }
      const count = data?.result?.violations?.length ?? 0;
      toast.success(count > 0 ? tFill("savedWithViolations", { count }) : tFill("saved"));
      reset();
      onSaved();
      pendingFocus.current = null;
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : tFill("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  /** «Как в прошлый раз»: значения прошлой записи ложатся в клетки, ничего не сохраняя. */
  function fillRepeat() {
    if (!repeat) return;
    const cells: Record<string, InlineRaw> = {};
    const rest: ChecklistAnswers = {};
    for (const [id, answer] of Object.entries(repeat)) {
      const question = questions.get(id);
      if (!question) continue;
      if (inlineControl(question)) cells[id] = inlineRawOf(question, answer);
      else rest[id] = answer;
    }
    setRaw((previous) => ({ ...previous, ...cells }));
    setExtra((previous) => ({ ...previous, ...rest }));
    setErrors({});
    focusEntry(null);
  }

  const firstError = Object.keys(errors)[0];
  const entry: SheetEntry | null = definition
    ? {
        questions,
        raw,
        errors,
        visible,
        violations,
        filled,
        busy,
        change,
        save: () => void save(),
        openDialog: () => onDialog({ answers: typed.answers, reason: null }),
      }
    : null;
  return {
    entry,
    /** Набранное в строке — с ним открывается окно по «Заполнить». */
    answers: typed.answers,
    canRepeat: !!definition && !!repeat && Object.keys(repeat).length > 0,
    fillRepeat,
    reset,
    /** Первая ошибка строки словами — под листом. */
    message: firstError ? t("cellError", { title: questions.get(firstError)?.title ?? "", error: errors[firstError] }) : null,
  };
}

// ------------------------------------------------------------- клетки ввода

const FIELD =
  "h-7 w-full min-w-0 rounded-md px-1.5 text-[12.5px] outline-none transition-colors duration-150 placeholder:text-[#9b9fb3] focus-visible:ring-2 focus-visible:ring-[#5566f6] disabled:opacity-60";
const FIELD_PLAIN = "bg-[var(--app-veil)] text-[#0b1024] hover:bg-[var(--app-veil-hover)]";
const FIELD_VIOLATION = "bg-[#fff4f2] font-semibold text-[#a13a32]";
const FIELD_ERROR = "ring-2 ring-[#e0685c]";

type Segment = { value: string; label: string; keys: string[]; violation: boolean };

/** Да / Нет / н/п одной клеткой: один шаг Tab, стрелки и буквы меняют значение. */
function Segments({
  label,
  segments,
  value,
  onChange,
  onEnter,
  error,
  disabled,
}: {
  label: string;
  segments: Segment[];
  value: string | null;
  onChange: (value: string | null) => void;
  onEnter: () => void;
  error?: string;
  disabled: boolean;
}) {
  const index = segments.findIndex((segment) => segment.value === value);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      onEnter();
      return;
    }
    if (disabled || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = index < 0 ? (step > 0 ? 0 : segments.length - 1) : (index + step + segments.length) % segments.length;
      onChange(segments[next].value);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      onChange(segments[(index + 1) % segments.length].value);
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      onChange(null);
      return;
    }
    const key = event.key.toLowerCase();
    const match = segments.find((segment) => segment.keys.includes(key));
    if (match) {
      event.preventDefault();
      onChange(match.value);
    }
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-invalid={error ? true : undefined}
      title={error || undefined}
      tabIndex={disabled ? -1 : 0}
      data-own-entry-control
      onKeyDown={onKeyDown}
      className={`flex h-7 w-full min-w-0 items-stretch gap-0.5 rounded-md bg-[var(--app-veil)] p-0.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#5566f6] ${error ? FIELD_ERROR : ""} ${disabled ? "opacity-60" : ""}`}
    >
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <button
            key={segment.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={-1}
            disabled={disabled}
            data-own-entry-option={segment.value}
            onClick={() => onChange(selected ? null : segment.value)}
            className={`min-w-0 flex-1 truncate rounded px-0.5 text-[11.5px] font-medium leading-none transition-colors duration-150 ${
              selected ? (segment.violation ? "bg-[#a13a32] text-white" : "bg-[#5566f6] text-white") : "text-[#3c4053] hover:bg-[var(--app-veil-hover)]"
            }`}
          >
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Клетка строки ввода. `compact` — столбец дня на листе «По дням»: знаки
 * вместо слов. На телефоне и на бумаге клетка пустая.
 */
export function SheetEntryCell({ entry, column, compact = false }: { entry: SheetEntry; column: { id: string; title: string }; compact?: boolean }) {
  const t = useTranslations("ownJournals.entry");
  const question = entry.questions.get(column.id);
  if (!question || !entry.visible.has(column.id)) return null;
  const control = inlineControl(question);
  const error = entry.errors[column.id];
  const violation = entry.violations.has(column.id);
  const raw = entry.raw[column.id] ?? null;
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    entry.save();
  };
  const tone = `${violation ? FIELD_VIOLATION : FIELD_PLAIN} ${error ? FIELD_ERROR : ""}`;
  let body;
  if (control === "number" || control === "scale" || control === "text") {
    body = (
      <input
        data-own-entry-control
        type="text"
        inputMode={control === "text" ? "text" : "decimal"}
        value={typeof raw === "string" ? raw : ""}
        onChange={(event) => entry.change(column.id, event.target.value)}
        onKeyDown={onEnter}
        disabled={entry.busy}
        aria-label={column.title}
        aria-invalid={error ? true : undefined}
        title={error || undefined}
        placeholder={control === "scale" ? `${question.min}–${question.max}` : undefined}
        maxLength={control === "text" ? 10000 : 24}
        autoComplete="off"
        className={`${FIELD} ${tone} ${control === "text" ? "text-left" : "text-center tabular-nums"}`}
      />
    );
  } else if (control === "yes_no" || control === "checkbox") {
    const yes = compact ? "+" : t("yes");
    const no = compact ? "−" : t("no");
    // Буквы — из словаря языка («д»/«н», y/n, h/y): одна и та же клавиша в разных
    // языках значит разное, поэтому общих букв нет, только «+», «−», 1 и 0.
    const yesKeys = ["+", "1", ...t("yesKeys")];
    const noKeys = ["-", "−", "0", ...t("noKeys")];
    const segments: Segment[] =
      control === "checkbox"
        ? [
            { value: "true", label: yes, keys: yesKeys, violation: inlineViolation(question, true) },
            { value: "false", label: no, keys: noKeys, violation: inlineViolation(question, false) },
          ]
        : [
            { value: "yes", label: yes, keys: yesKeys, violation: inlineViolation(question, "yes") },
            { value: "no", label: no, keys: noKeys, violation: inlineViolation(question, "no") },
            ...(question.labels?.na === "" ? [] : [{ value: "na", label: t("na"), keys: ["/"], violation: inlineViolation(question, "na") }]),
          ];
    const value = control === "checkbox" ? (typeof raw === "boolean" ? String(raw) : null) : typeof raw === "string" ? raw : null;
    body = (
      <Segments
        label={column.title}
        segments={segments}
        value={value}
        onChange={(next) => entry.change(column.id, control === "checkbox" ? (next === null ? null : next === "true") : next)}
        onEnter={entry.save}
        error={error}
        disabled={entry.busy}
      />
    );
  } else if (control === "choice") {
    body = (
      <select
        data-own-entry-control
        value={typeof raw === "string" ? raw : ""}
        onChange={(event) => entry.change(column.id, event.target.value || null)}
        onKeyDown={onEnter}
        disabled={entry.busy}
        aria-label={column.title}
        aria-invalid={error ? true : undefined}
        title={error || undefined}
        className={`${FIELD} ${tone} cursor-pointer`}
      >
        <option value="">—</option>
        {question.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  } else {
    // Фото, подпись, несколько вариантов, дата и время — в окне.
    const done = entry.filled.has(column.id);
    body = (
      <button
        type="button"
        data-own-entry-dialog
        onClick={entry.openDialog}
        disabled={entry.busy}
        aria-label={`${column.title}: ${t("inDialogHint")}`}
        title={t("inDialogHint")}
        className={`inline-flex h-7 w-full min-w-0 items-center justify-center gap-1 rounded-md px-1 text-[11.5px] font-medium transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5566f6] disabled:opacity-60 ${
          done ? "bg-[#eef1ff] text-[#3848c7]" : "bg-[var(--app-veil)] text-[#3c4053]"
        }`}
      >
        <PanelTopOpen className="size-3.5 shrink-0" aria-hidden />
        {compact ? null : <span className="truncate">{done ? t("inDialogDone") : t("inDialog")}</span>}
      </button>
    );
  }
  return (
    <div
      className="hidden sm:block print:!hidden"
      data-own-entry-cell={column.id}
      data-error={error ? "true" : undefined}
      data-violation={violation ? "true" : undefined}
    >
      {body}
    </div>
  );
}

/** «Записать» в клетке ответственного: подпись под строкой и есть её сохранение. */
export function SheetEntrySave({ entry }: { entry: SheetEntry }) {
  const t = useTranslations("ownJournals.entry");
  return (
    <button
      type="button"
      data-own-entry-save
      onClick={entry.save}
      disabled={entry.busy}
      className="hidden h-7 w-full min-w-0 items-center justify-center rounded-md bg-[#eef1ff] px-2 text-[12px] font-semibold text-[#3848c7] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5566f6] disabled:opacity-60 sm:inline-flex print:!hidden"
    >
      {entry.busy ? t("saving") : t("save")}
    </button>
  );
}
