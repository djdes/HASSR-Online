"use client";

import { Plus, Trash2 } from "lucide-react";

import type { MailingKindFieldsProps } from "@/components/mailing/kind-fields";
import { CommonFields, Counter, HINT, LABEL, SMALL_BUTTON, TEXTAREA, TailFields, TextField } from "@/components/mailing/regular-fields";
import {
  CHECKLIST_ITEMS_MAX,
  CHECKLIST_LIMITS,
  CHECKLIST_SECTIONS_MAX,
  checklistCount,
  checksLabel,
  coerceChecklistPayload,
  type ChecklistMailPayload,
  type ChecklistSection,
} from "@/lib/mailing/kinds/checklist-shared";

/**
 * Поля вида «Чек-лист»: плашка и заголовок тёмной шапки, вступление,
 * до четырёх разделов с пунктами (по одному на строку), совет под списком
 * и кнопка. Каждую неделю или сезон — новая рассылка с тем же
 * оформлением: поменять плашку, заголовок и пункты.
 */
export default function ChecklistFields({ payload, onChange, disabled }: MailingKindFieldsProps<ChecklistMailPayload>) {
  const value = coerceChecklistPayload(payload);
  const set = (patch: Partial<ChecklistMailPayload>) => onChange({ ...value, ...patch });
  const setSection = (index: number, patch: Partial<ChecklistSection>) =>
    set({ sections: value.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  const count = checklistCount({ sections: value.sections.map((s) => ({ ...s, items: s.items.filter((item) => item.trim()) })) });

  return (
    <div className="space-y-4" data-testid="mailing-fields-checklist">
      <CommonFields
        value={value}
        set={set}
        disabled={disabled}
        between={
          <TextField
            label="Плашка над заголовком"
            name="kicker"
            value={value.kicker}
            max={CHECKLIST_LIMITS.kicker}
            disabled={disabled}
            placeholder="Чек-лист на неделю"
            onChange={(kicker) => set({ kicker })}
          />
        }
      />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-[#0b1024]">Разделы и пункты</div>
          <span className="text-[12px] text-[#6f7282] tabular-nums">{checksLabel(count)}</span>
        </div>
        {value.sections.map((section, i) => {
          const filled = section.items.filter((item) => item.trim()).length;
          return (
            <div key={i} className="rounded-2xl border border-[#ececf4] bg-white p-4" data-testid="checklist-section">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <TextField
                    label={`Раздел ${i + 1}`}
                    name={`sections.${i}.title`}
                    value={section.title}
                    max={CHECKLIST_LIMITS.section}
                    disabled={disabled}
                    placeholder="Каждый день"
                    onChange={(title) => setSection(i, { title })}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Убрать раздел"
                  className={`${SMALL_BUTTON} mb-1`}
                  disabled={disabled || value.sections.length <= 1}
                  onClick={() => set({ sections: value.sections.filter((_, j) => j !== i) })}
                >
                  <Trash2 className="size-3.5 text-[#a13a32]" />
                </button>
              </div>
              <label className="mt-3 block">
                <span className={LABEL}>
                  Пункты — по одному на строку
                  <span className={`tabular-nums text-[12px] font-normal ${filled > CHECKLIST_ITEMS_MAX ? "text-[#a13a32]" : "text-[#9b9fb3]"}`}>
                    {filled}/{CHECKLIST_ITEMS_MAX}
                  </span>
                </span>
                <textarea
                  name={`sections.${i}.items`}
                  value={section.items.join("\n")}
                  disabled={disabled}
                  rows={Math.max(3, Math.min(CHECKLIST_ITEMS_MAX, section.items.length + 1))}
                  onChange={(e) => setSection(i, { items: e.target.value.split("\n") })}
                  className={TEXTAREA}
                />
              </label>
            </div>
          );
        })}
        <button
          type="button"
          className={SMALL_BUTTON}
          disabled={disabled || value.sections.length >= CHECKLIST_SECTIONS_MAX}
          onClick={() => set({ sections: [...value.sections, { title: "", items: [] }] })}
        >
          <Plus className="size-3.5 text-[#5566f6]" /> Добавить раздел
        </button>
        <p className={HINT}>Пункт — одно действие, до {CHECKLIST_LIMITS.item} знаков. Письмо распечатывают: десять пунктов полезнее тридцати.</p>
      </section>

      <label className="block">
        <span className={LABEL}>
          Совет под списком (можно пусто)
          <Counter value={value.tip} max={CHECKLIST_LIMITS.tip} />
        </span>
        <textarea name="tip" value={value.tip} disabled={disabled} maxLength={CHECKLIST_LIMITS.tip} rows={3} onChange={(e) => set({ tip: e.target.value })} className={TEXTAREA} />
      </label>

      <TailFields value={value} set={set} disabled={disabled} />
    </div>
  );
}
