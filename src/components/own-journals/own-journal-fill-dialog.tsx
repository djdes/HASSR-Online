"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChecklistQuestionForm } from "@/components/checklists/checklist-question-form";
import { checklistDefinitionSchema, type ChecklistAnswers, type ChecklistDefinition } from "@/lib/custom-checklists";
import type { ChecklistEvidence } from "@/lib/custom-checklist-rules";
import { evaluateChecklistRun, validateChecklistRun } from "@/lib/custom-checklist-runtime";
import { OWN_BUTTON_PRIMARY, OWN_BUTTON_SOFT } from "./own-journal-entry";

/**
 * «Заполнить»: новая запись своего журнала. Форма и проверки — движка
 * чек-листов (обязательные ответы, комментарий и фото по логике, досрочная
 * остановка); сохранённая запись — завершённая проверка, она ложится строкой
 * на лист. Незавершённая запись у человека одна: закрыл окно — продолжит её же.
 */
type Draft = { id: string; definition: ChecklistDefinition; updatedAt: string };

export function OwnJournalFillDialog({
  journalId,
  title,
  onClose,
  onSaved,
  onLocked,
}: {
  journalId: string;
  title: string;
  onClose: () => void;
  onSaved: () => void;
  /** Сервер ответил 402 — открыть окно тарифа. */
  onLocked: () => void;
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

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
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
        const response = await fetch(`/api/checklists/inspections/${startedBody.id}`, { cache: "no-store" });
        const loadedBody = (await response.json().catch(() => null)) as
          | { inspection?: { id: string; snapshot: unknown; answers: ChecklistAnswers; evidence?: ChecklistEvidence; updatedAt: string }; error?: string }
          | null;
        if (!alive) return;
        const definition = checklistDefinitionSchema.safeParse(loadedBody?.inspection?.snapshot);
        if (!response.ok || !loadedBody?.inspection || !definition.success) throw new Error(loadedBody?.error || t("startFailed"));
        const item = loadedBody.inspection;
        loaded.current = JSON.stringify({ answers: item.answers ?? {}, evidence: item.evidence ?? {} });
        setAnswers(item.answers ?? {});
        setEvidence(item.evidence ?? {});
        setDraft({ id: item.id, definition: definition.data, updatedAt: item.updatedAt });
      } catch (reason) {
        if (alive) setFailure(reason instanceof Error && reason.message ? reason.message : t("startFailed"));
      }
    })();
    return () => {
      alive = false;
    };
  }, [journalId, t]);

  const result = useMemo(() => (draft ? evaluateChecklistRun(draft.definition, answers) : null), [draft, answers]);
  const percent = result && result.score.possible > 0 ? (result.zeroScore ? 0 : Math.round((result.score.earned / result.score.possible) * 100)) : null;

  async function send(complete: boolean): Promise<boolean> {
    if (!draft) return false;
    const response = await fetch(`/api/checklists/inspections/${draft.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers, evidence, complete, updatedAt: draft.updatedAt }),
    });
    const data = (await response.json().catch(() => null)) as
      | { inspection?: { updatedAt: string }; error?: string; errors?: Record<string, string> }
      | null;
    if (response.status === 402) {
      onLocked();
      return false;
    }
    if (!response.ok) {
      if (data?.errors) setErrors(data.errors);
      throw new Error(data?.error || t("saveFailed"));
    }
    return true;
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
      if (await send(true)) {
        toast.success(result && result.violations.length > 0 ? t("savedWithViolations", { count: result.violations.length }) : t("saved"));
        onSaved();
      }
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  /** Закрыли, не сохранив: начатое остаётся черновиком, если запись не остановлена логикой. */
  function close() {
    if (busy) return;
    const dirty = draft && JSON.stringify({ answers, evidence }) !== loaded.current;
    if (dirty && uploads === 0 && result && !result.stopped && Object.keys(validateChecklistRun(draft.definition, answers, evidence, false)).length === 0) {
      void send(false).catch(() => undefined);
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]" data-own-journal-fill>
        <DialogHeader className="px-5 pt-5 pb-3 sm:px-6">
          <DialogTitle className="text-[20px] leading-tight">{t("title")}</DialogTitle>
          <DialogDescription className="text-[13.5px] leading-[1.5]">{title}</DialogDescription>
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
            {busy ? t("saving") : t("save")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
