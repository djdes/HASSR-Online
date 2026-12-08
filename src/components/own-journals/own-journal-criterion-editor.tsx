"use client";

import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, Camera, Copy, MessageSquare, OctagonX, Plus, Trash2, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { ChecklistConditionEditor, ChecklistQuestionSettings } from "@/components/checklists/checklist-question-settings";
import { defaultChecklistCondition, type ChecklistQuestion } from "@/lib/custom-checklists";
import {
  OWN_JOURNAL_PLAIN_TYPES,
  OWN_JOURNAL_SCORED_TYPES,
  badAnswerCondition,
  isScoredJournalType,
  journalNorm,
  quickActionOn,
  setJournalNorm,
  setQuickAction,
  type QuickAction,
} from "@/lib/own-journals";
import type { OwnJournalQuestionType } from "./own-journal-types";

/**
 * Редактор выбранного критерия прямо в структуре: название, тип ответа, вес
 * (когда журнал оценивают в баллах), норма, варианты, быстрая логика на «плохой» ответ и условие показа. Полные
 * настройки движка чек-листов (свои баллы, несколько правил, файлы-примеры) —
 * в раскрывающемся блоке ниже, тем же компонентом, что в чек-листах.
 */
const LABEL = "text-[12.5px] font-medium text-[#3c4053]";
const SELECT =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
const ICON_BUTTON =
  "inline-flex size-9 items-center justify-center rounded-xl text-[#3c4053] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-40";

const QUICK_ICONS = { comment: MessageSquare, photo: Camera, stop: OctagonX } as const;
const uid = () => crypto.randomUUID();

function toNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

export function OwnJournalCriterionEditor({
  question: q,
  journalId,
  preceding,
  canRemove,
  scoring,
  onPatch,
  onRetype,
  onStep,
  onDuplicate,
  onRemove,
  onUploadState,
}: {
  question: ChecklistQuestion;
  journalId: string;
  /** Критерии выше по списку — от них может зависеть показ этого. */
  preceding: ChecklistQuestion[];
  canRemove: boolean;
  /** Журнал оценивают в баллах: без этого вес и баллы ответов не показываем. */
  scoring: boolean;
  onPatch: (patch: Partial<ChecklistQuestion>) => void;
  onRetype: (type: OwnJournalQuestionType) => void;
  onStep: (direction: "up" | "down") => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onUploadState: (uploading: boolean) => void;
}) {
  const t = useTranslations("ownJournals.builder.editor");
  const tTypes = useTranslations("ownJournals.types");
  const scored = isScoredJournalType(q.type);
  const norm = journalNorm(q);
  const bad = badAnswerCondition(q);
  const parents = preceding.filter((item) => !["info", "photo", "signature"].includes(item.type));
  const parent = q.showIf ? preceding.find((item) => item.id === q.showIf?.questionId) : undefined;
  const hasLogic = !["photo", "text", "info", "signature"].includes(q.type);

  return (
    <div className="mt-2 space-y-4 px-1 pb-1 pt-2" data-own-criterion-editor={q.id}>
      <label className="block space-y-1.5">
        <span className={LABEL}>{t("name")}</span>
        <Input value={q.title} maxLength={300} data-own-criterion-title onChange={(event) => onPatch({ title: event.target.value })} />
      </label>

      <div className={`grid gap-3 ${scored && scoring ? "sm:grid-cols-[minmax(0,1fr)_110px]" : ""}`}>
        <label className="block space-y-1.5">
          <span className={LABEL}>{t("type")}</span>
          <select className={SELECT} value={q.type} data-own-criterion-type onChange={(event) => onRetype(event.target.value as OwnJournalQuestionType)}>
            <optgroup label={scoring ? t("scored") : t("answers")}>
              {OWN_JOURNAL_SCORED_TYPES.map((type) => (
                <option key={type} value={type}>
                  {tTypes(`${type}.title`)}
                </option>
              ))}
            </optgroup>
            <optgroup label={scoring ? t("plain") : t("extras")}>
              {OWN_JOURNAL_PLAIN_TYPES.map((type) => (
                <option key={type} value={type}>
                  {tTypes(`${type}.title`)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {scored && scoring ? (
          <label className="block space-y-1.5">
            <span className={LABEL}>{t("weight")}</span>
            <Input
              type="number"
              min={0}
              max={1000}
              step="any"
              value={q.weight}
              data-own-criterion-weight
              onChange={(event) => onPatch({ weight: Math.max(0, Math.min(1000, toNumber(event.target.value) ?? 0)) })}
            />
          </label>
        ) : null}
      </div>

      {q.type !== "info" ? (
        <label className="flex items-center gap-2 text-[14px] text-[#0b1024]">
          <Checkbox checked={q.required} onCheckedChange={(checked) => onPatch({ required: checked === true })} />
          {t("required")}
        </label>
      ) : null}

      <label className="block space-y-1.5">
        <span className={LABEL}>{q.type === "info" ? t("infoText") : t("hint")}</span>
        <Textarea
          value={q.description}
          maxLength={3000}
          rows={2}
          placeholder={t("hintPlaceholder")}
          onChange={(event) => onPatch({ description: event.target.value })}
        />
      </label>

      {q.type === "number" ? (
        <div className="space-y-1.5">
          <span className={LABEL}>{t("norm")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-[#6f7282]">{t("normFrom")}</span>
            <Input
              className="w-24"
              type="number"
              step="any"
              aria-label={t("normFromAria")}
              data-own-criterion-norm="from"
              value={norm.from ?? ""}
              onChange={(event) => onPatch(setJournalNorm(q, toNumber(event.target.value), norm.to))}
            />
            <span className="text-[13px] text-[#6f7282]">{t("normTo")}</span>
            <Input
              className="w-24"
              type="number"
              step="any"
              aria-label={t("normToAria")}
              data-own-criterion-norm="to"
              value={norm.to ?? ""}
              onChange={(event) => onPatch(setJournalNorm(q, norm.from, toNumber(event.target.value)))}
            />
            <Input
              className="w-24"
              maxLength={40}
              aria-label={t("unit")}
              placeholder={t("unit")}
              value={q.unit ?? ""}
              onChange={(event) => onPatch({ unit: event.target.value || undefined })}
            />
          </div>
          <p className="text-[12.5px] leading-[1.45] text-[#6f7282]">{t("normHint")}</p>
        </div>
      ) : null}

      {q.type === "scale" ? (
        <div className="space-y-1.5">
          <span className={LABEL}>{t("scale")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-[#6f7282]">{t("normFrom")}</span>
            <Input
              className="w-20"
              type="number"
              aria-label={t("scaleMin")}
              value={q.min}
              onChange={(event) => {
                const min = toNumber(event.target.value) ?? 0;
                onPatch({ min, max: Math.max(q.max, min + 1) });
              }}
            />
            <span className="text-[13px] text-[#6f7282]">{t("normTo")}</span>
            <Input
              className="w-20"
              type="number"
              aria-label={t("scaleMax")}
              value={q.max}
              onChange={(event) => onPatch({ max: Math.max(q.min + 1, toNumber(event.target.value) ?? q.min + 1) })}
            />
          </div>
        </div>
      ) : null}

      {q.type === "choice" || q.type === "multi" ? (
        <div className="space-y-2">
          <span className={LABEL}>{t("options")}</span>
          {q.options.map((option, index) => (
            <div key={option.value} className="flex flex-wrap items-center gap-2">
              <Input
                className="min-w-0 flex-1"
                maxLength={200}
                aria-label={t("optionLabel", { number: String(index + 1) })}
                value={option.label}
                onChange={(event) => onPatch({ options: q.options.map((item, i) => (i === index ? { ...item, label: event.target.value } : item)) })}
              />
              <label className="flex items-center gap-1.5 text-[13px] text-[#3c4053]">
                <Checkbox
                  checked={option.violation === true}
                  onCheckedChange={(checked) =>
                    onPatch({
                      options: q.options.map((item, i) => (i === index ? { ...item, violation: checked === true, score: checked === true ? 0 : item.score || 1 } : item)),
                    })
                  }
                />
                {t("optionViolation")}
              </label>
              <button
                type="button"
                disabled={q.options.length <= 1}
                aria-label={t("optionRemove", { number: String(index + 1) })}
                onClick={() => onPatch({ options: q.options.filter((_, i) => i !== index) })}
                className={ICON_BUTTON}
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={q.options.length >= 40}
            onClick={() => onPatch({ options: [...q.options, { value: uid(), label: t("optionNew", { number: String(q.options.length + 1) }), score: 1 }] })}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-40"
          >
            <Plus className="size-4" aria-hidden />
            {t("optionAdd")}
          </button>
        </div>
      ) : null}

      {hasLogic ? (
        <div className="space-y-2" data-own-criterion-quick>
          <span className={LABEL}>{t("quick.title")}</span>
          <p className="text-[12.5px] leading-[1.45] text-[#6f7282]">
            {q.type === "yes_no" || q.type === "checkbox"
              ? t("quick.badNo")
              : q.type === "number" || q.type === "scale" || q.type === "datetime"
                ? bad
                  ? t("quick.badNorm")
                  : t("quick.needNorm")
                : bad
                  ? t("quick.badOption")
                  : t("quick.needOption")}
          </p>
          <div className="flex flex-wrap gap-2">
            {(["comment", "photo", "stop"] as const satisfies readonly QuickAction[]).map((action) => {
              const on = quickActionOn(q, action);
              const Icon = QUICK_ICONS[action];
              return (
                <button
                  key={action}
                  type="button"
                  disabled={!bad}
                  aria-pressed={on}
                  data-own-criterion-quick-action={action}
                  onClick={() => onPatch({ logic: setQuickAction(q, action, !on, uid) })}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-40 ${
                    on ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]" : "border-transparent bg-[var(--app-veil)] text-[#0b1024] hover:bg-[var(--app-veil-hover)]"
                  }`}
                >
                  <Icon className="size-4" aria-hidden />
                  {t(`quick.${action}`)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {parents.length > 0 ? (
        <div className="space-y-1.5">
          <span className={LABEL}>{t("showIf")}</span>
          <select
            className={SELECT}
            aria-label={t("showIf")}
            value={q.showIf?.questionId ?? ""}
            onChange={(event) => {
              const next = parents.find((item) => item.id === event.target.value);
              onPatch({ showIf: next ? { questionId: next.id, ...defaultChecklistCondition(next) } : undefined });
            }}
          >
            <option value="">{t("showAlways")}</option>
            {parents.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          {q.showIf && parent ? (
            <ChecklistConditionEditor
              type={parent.type}
              options={parent.options}
              labels={parent.labels}
              value={{ operator: q.showIf.operator ?? "eq", value: q.showIf.value, upper: q.showIf.upper }}
              onChange={(condition) => onPatch({ showIf: { questionId: parent.id, ...condition } })}
            />
          ) : null}
        </div>
      ) : null}

      <ChecklistQuestionSettings question={q} onChange={onPatch} templateId={journalId} onUploadState={onUploadState} scoring={scoring} />

      <div className="flex flex-wrap items-center gap-1 pt-1">
        <button type="button" className={ICON_BUTTON} aria-label={t("moveUp")} title={t("moveUp")} data-own-criterion-step="up" onClick={() => onStep("up")}>
          <ArrowUp className="size-4" aria-hidden />
        </button>
        <button type="button" className={ICON_BUTTON} aria-label={t("moveDown")} title={t("moveDown")} data-own-criterion-step="down" onClick={() => onStep("down")}>
          <ArrowDown className="size-4" aria-hidden />
        </button>
        <button type="button" className={ICON_BUTTON} aria-label={t("duplicate")} title={t("duplicate")} onClick={onDuplicate}>
          <Copy className="size-4" aria-hidden />
        </button>
        <label className="ml-2 flex items-center gap-2 text-[13px] text-[#3c4053]">
          <Checkbox checked={q.active} onCheckedChange={(checked) => onPatch({ active: checked === true })} />
          {t("active")}
        </label>
        <button
          type="button"
          disabled={!canRemove}
          title={canRemove ? t("remove") : t("removeLast")}
          aria-label={t("remove")}
          data-own-criterion-remove
          onClick={onRemove}
          className={`${ICON_BUTTON} ml-auto hover:!bg-[#fff4f2] hover:text-[#a13a32]`}
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
