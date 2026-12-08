"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { History } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChecklistQuestionForm } from "@/components/checklists/checklist-question-form";
import { allChecklistQuestions, checklistDefinitionSchema, type ChecklistAnswers, type ChecklistDefinition } from "@/lib/custom-checklists";
import type { ChecklistEvidence } from "@/lib/custom-checklist-rules";
import { evaluateChecklistRun, validateChecklistRun } from "@/lib/custom-checklist-runtime";
import type { InlineDialogReason } from "@/lib/own-journal-inline";
import { OWN_BUTTON_PRIMARY, OWN_BUTTON_SOFT } from "./own-journal-entry";

/**
 * «Заполнить»: новая запись своего журнала. Форма и проверки — движка
 * чек-листов (обязательные ответы, комментарий и фото по логике, досрочная
 * остановка); сохранённая запись — завершённая проверка, она ложится строкой
 * на лист. Незавершённая запись у человека одна: закрыл окно — продолжит её же.
 *
 * То же окно исправляет сохранённую запись (`record`, 2026-12-08): открывается
 * с её ответами и подтверждениями, время и автор записи не меняются.
 */
type Draft = { id: string; definition: ChecklistDefinition; updatedAt: string };

/** Запись, которую исправляют: её время и ответственный — в заголовке окна. */
export type OwnJournalFillRecord = { id: string; moment: string; signer: string };

export function OwnJournalFillDialog({
  journalId,
  title,
  onClose,
  onSaved,
  onLocked,
  initialAnswers,
  reason = null,
  repeat = null,
  record = null,
  showScore = true,
}: {
  journalId: string;
  title: string;
  onClose: () => void;
  onSaved: () => void;
  /** Сервер ответил 402 — открыть окно тарифа. */
  onLocked: () => void;
  /** Набранное в строке листа — окно открывается с этими ответами. */
  initialAnswers?: ChecklistAnswers;
  /** Почему запись со строки листа попала в окно — строка над формой. */
  reason?: InlineDialogReason | null;
  /** Ответы прошлой записи для «как в прошлый раз»; null — кнопки нет. */
  repeat?: ChecklistAnswers | null;
  /** Исправление сохранённой записи вместо новой. */
  record?: OwnJournalFillRecord | null;
  /** Журнал оценивают в баллах: внизу окна виден итог. */
  showScore?: boolean;
}) {
  const t = useTranslations("ownJournals.fill");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [answers, setAnswers] = useState<ChecklistAnswers>({});
  const [evidence, setEvidence] = useState<ChecklistEvidence>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const loaded = useRef("");
  const body = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onLocked, onClose });
  callbacks.current = { onLocked, onClose };
  const recordId = record?.id ?? null;
  const typed = useRef(initialAnswers);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let id = recordId;
        if (!id) {
          const started = await fetch("/api/checklists/inspections", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ templateId: journalId }),
          });
          const startedBody = (await started.json().catch(() => null)) as { id?: string; error?: string } | null;
          if (!alive) return;
          if (started.status === 402) {
            callbacks.current.onLocked();
            return;
          }
          if (!started.ok || !startedBody?.id) throw new Error(startedBody?.error || t("startFailed"));
          id = startedBody.id;
        }
        const response = await fetch(`/api/checklists/inspections/${id}`, { cache: "no-store" });
        const loadedBody = (await response.json().catch(() => null)) as
          | { inspection?: { id: string; snapshot: unknown; answers: ChecklistAnswers; evidence?: ChecklistEvidence; updatedAt: string }; error?: string }
          | null;
        if (!alive) return;
        const definition = checklistDefinitionSchema.safeParse(loadedBody?.inspection?.snapshot);
        if (!response.ok || !loadedBody?.inspection || !definition.success) throw new Error(loadedBody?.error || t("startFailed"));
        const item = loadedBody.inspection;
        loaded.current = JSON.stringify({ answers: item.answers ?? {}, evidence: item.evidence ?? {} });
        // Набранное на листе ложится поверх черновика; ответы на критерии, которых в записи нет, отбрасываем.
        const known = new Set(allChecklistQuestions(definition.data).map((question) => question.id));
        const fromSheet = Object.fromEntries(Object.entries(typed.current ?? {}).filter(([key]) => known.has(key)));
        setAnswers({ ...(item.answers ?? {}), ...fromSheet });
        setEvidence(item.evidence ?? {});
        setDraft({ id: item.id, definition: definition.data, updatedAt: item.updatedAt });
      } catch (reason) {
        if (alive) setFailure(reason instanceof Error && reason.message ? reason.message : t("startFailed"));
      }
    })();
    return () => {
      alive = false;
    };
  }, [journalId, recordId, t]);

  const result = useMemo(() => (draft ? evaluateChecklistRun(draft.definition, answers) : null), [draft, answers]);
  const percent = showScore && result && result.score.possible > 0 ? (result.zeroScore ? 0 : Math.round((result.score.earned / result.score.possible) * 100)) : null;

  /** null — сервер ответил 402 (открыто окно тарифа); иначе ответ сервера. */
  async function send(complete: boolean): Promise<{ changed?: boolean } | null> {
    if (!draft) return null;
    const response = await fetch(recordId ? `/api/journals/own/${journalId}/records/${recordId}` : `/api/checklists/inspections/${draft.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(recordId ? { answers, evidence, updatedAt: draft.updatedAt } : { answers, evidence, complete, updatedAt: draft.updatedAt }),
    });
    const data = (await response.json().catch(() => null)) as
      | { changed?: boolean; error?: string; errors?: Record<string, string> }
      | null;
    if (response.status === 402) {
      onLocked();
      return null;
    }
    if (!response.ok) {
      if (data?.errors) setErrors(data.errors);
      throw new Error(data?.error || t(recordId ? "editFailed" : "saveFailed"));
    }
    return data ?? {};
  }

  async function save() {
    if (!draft || busy || uploads > 0) return;
    const problems = validateChecklistRun(draft.definition, answers, evidence, true);
    setErrors(problems);
    if (Object.keys(problems).length > 0) {
      toast.error(t("checkAnswers"));
      requestAnimationFrame(() => body.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    setBusy(true);
    try {
      const sent = await send(true);
      if (!sent) return;
      if (recordId && sent.changed === false) {
        toast.message(t("editUnchanged"));
        onClose();
        return;
      }
      if (recordId) toast.success(t("edited"));
      else toast.success(result && result.violations.length > 0 ? t("savedWithViolations", { count: result.violations.length }) : t("saved"));
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error && failure.message ? failure.message : t(recordId ? "editFailed" : "saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  /** «Как в прошлый раз»: ответы прошлой записи поверх набранного; сохраняет человек сам. */
  function applyRepeat() {
    if (!draft || !repeat) return;
    const known = new Set(allChecklistQuestions(draft.definition).map((question) => question.id));
    setAnswers((previous) => ({ ...previous, ...Object.fromEntries(Object.entries(repeat).filter(([key]) => known.has(key))) }));
  }
  const canRepeat = !recordId && !!repeat && Object.keys(repeat).length > 0;

  /**
   * Закрыли, не сохранив: начатое остаётся черновиком, если запись не остановлена
   * логикой. Исправление сохранённой записи без «Сохранить» ничего не меняет.
   */
  function close() {
    if (busy) return;
    const dirty = !recordId && draft && JSON.stringify({ answers, evidence }) !== loaded.current;
    if (dirty && uploads === 0 && result && !result.stopped && Object.keys(validateChecklistRun(draft.definition, answers, evidence, false)).length === 0) {
      void send(false).catch(() => undefined);
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]" data-own-journal-fill={recordId ? "edit" : "new"}>
        <DialogHeader className="px-5 pt-5 pb-3 sm:px-6">
          <DialogTitle className="text-[20px] leading-tight">{t(record ? "editTitle" : "title")}</DialogTitle>
          <DialogDescription className="text-[13.5px] leading-[1.5]">
            {record ? `${title}. ${t("editHint", { moment: record.moment, name: record.signer || "—" })}` : title}
          </DialogDescription>
        </DialogHeader>
        <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
          {failure ? (
            <p role="alert" className="rounded-2xl bg-[#fff4f2] px-4 py-3 text-[14px] text-[#a13a32]">
              {failure}
            </p>
          ) : !draft ? (
            <p className="py-10 text-center text-[14px] text-[#6f7282]">{t("loading")}</p>
          ) : (
            <>
              {reason ? (
                <p className="mb-3 rounded-2xl bg-[#eef1ff] px-4 py-2.5 text-[13.5px] leading-[1.5] text-[#28348f]" data-own-journal-fill-reason={reason}>
                  {t(`reason.${reason}`)}
                </p>
              ) : null}
              {record ? (
                <p className="mb-3 rounded-2xl bg-[var(--app-veil)] px-4 py-2.5 text-[13.5px] leading-[1.5] text-[#3c4053]" data-own-journal-fill-edit-note>
                  {t("editNote")}
                </p>
              ) : null}
              {canRepeat ? (
                <button
                  type="button"
                  onClick={applyRepeat}
                  disabled={busy}
                  data-own-journal-fill-repeat
                  className="mb-3 inline-flex h-9 items-center gap-2 rounded-xl bg-[var(--app-veil)] px-3 text-[13.5px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
                >
                  <History className="size-4 text-[#5566f6]" aria-hidden />
                  {t("repeat")}
                </button>
              ) : null}
              {draft.definition.description ? <p className="mb-4 text-[14px] leading-[1.55] text-[#3c4053]">{draft.definition.description}</p> : null}
              <ChecklistQuestionForm
                definition={draft.definition}
                answers={answers}
                onChange={setAnswers}
                evidence={evidence}
                onEvidenceChange={setEvidence}
                readOnly={busy}
                errors={errors}
                hideCategoryTitles
                upload={async (questionId, purpose, file) => {
                  if (file.size > 10 * 1024 * 1024) throw new Error(t("fileTooBig"));
                  setUploads((value) => value + 1);
                  try {
                    const formData = new FormData();
                    formData.set("file", file);
                    formData.set("inspectionId", draft.id);
                    formData.set("questionId", questionId);
                    formData.set("purpose", purpose);
                    formData.set("instances", "{}");
                    const response = await fetch("/api/checklists/attachments", { method: "POST", body: formData });
                    const data = (await response.json().catch(() => null)) as { attachment?: { ref: string }; error?: string } | null;
                    if (!response.ok || !data?.attachment) throw new Error(data?.error || t("uploadFailed"));
                    return data.attachment.ref;
                  } finally {
                    setUploads((value) => value - 1);
                  }
                }}
              />
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 bg-[var(--app-veil)] px-5 py-3 sm:px-6">
          <div className="min-w-0 flex-1 text-[13.5px] text-[#3c4053]" data-own-journal-fill-summary>
            {result?.stopped ? (
              <span className="font-medium text-[#a13a32]">{t("stopped")}</span>
            ) : result ? (
              <>
                {percent === null ? null : (
                  <span className="mr-3 font-semibold tabular-nums text-[#0b1024]">{t("score", { percent: String(percent) })}</span>
                )}
                {result.violations.length > 0 ? <span className="font-medium text-[#a13a32]">{t("violations", { count: result.violations.length })}</span> : null}
              </>
            ) : null}
          </div>
          <button type="button" onClick={close} disabled={busy} className={OWN_BUTTON_SOFT}>
            {t("cancel")}
          </button>
          <button type="button" onClick={() => void save()} disabled={!draft || busy || uploads > 0} className={OWN_BUTTON_PRIMARY} data-own-journal-fill-save>
            {busy ? t("saving") : t(recordId ? "saveEdit" : "save")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
