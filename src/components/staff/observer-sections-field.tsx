"use client";

import { useTranslations } from "next-intl";
import { Eye } from "lucide-react";
import type { MessageContract } from "@/i18n/message-contract";
import { cn } from "@/lib/utils";

/**
 * Разделы сайта «Наблюдателя» (2026-12-16): какие разделы он видит.
 * Список с галочками — общий для окна доступа сотрудника и карточки роли
 * на странице «Роли»; хотя бы один раздел остаётся отмеченным.
 */

type SectionKey = keyof MessageContract["navigation"]["shell"]["sections"];

export function ObserverSectionsChecklist(props: {
  options: readonly string[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const tSection = useTranslations("navigation.shell.sections");
  const t = useTranslations("staffManagement.access.observerSections");
  const toggle = (key: string) => {
    if (props.value.includes(key)) {
      if (props.value.length === 1) return;
      props.onChange(props.value.filter((item) => item !== key));
    } else {
      props.onChange(props.options.filter((item) => item === key || props.value.includes(item)));
    }
  };
  return (
    <div className="space-y-1.5" data-testid={props.testId}>
      <div role="group" aria-label={t("title")} className="grid gap-1.5 sm:grid-cols-2">
        {props.options.map((key) => {
          const checked = props.value.includes(key);
          const last = checked && props.value.length === 1;
          return (
            <label
              key={key}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition-colors",
                checked ? "bg-[#eef1ff] text-[#0b1024]" : "bg-[var(--app-veil)] text-[#3c4053] hover:bg-[var(--app-veil-hover)]",
                (props.disabled || last) && "cursor-not-allowed",
                props.disabled && "opacity-60",
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={props.disabled || last}
                onChange={() => toggle(key)}
                data-testid={props.testId ? `${props.testId}-${key}` : undefined}
                className="size-4 shrink-0 accent-[#5566f6]"
              />
              <span className="min-w-0 truncate">{tSection(key as SectionKey)}</span>
            </label>
          );
        })}
      </div>
      <p className="text-[12px] text-[#9b9fb3]">{t("atLeastOne")}</p>
    </div>
  );
}

/** В окне доступа: «Как у роли» или свои разделы человека. */
export function ObserverSectionsField(props: {
  options: readonly string[];
  /** null — как у роли. */
  value: readonly string[] | null;
  roleSections: readonly string[];
  onChange: (next: string[] | null) => void;
  readOnly: boolean;
}) {
  const t = useTranslations("staffManagement.access.observerSections");
  const tSection = useTranslations("navigation.shell.sections");
  const roleList = props.roleSections.map((key) => tSection(key as SectionKey)).join(", ");
  const custom = props.value !== null;
  const option = (selected: boolean, label: string, hint: string, onPick: () => void, testId: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={props.readOnly}
      onClick={onPick}
      data-testid={testId}
      className={cn(
        "w-full rounded-2xl px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:cursor-not-allowed",
        selected ? "bg-[#eef1ff]" : "bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]",
      )}
    >
      <span className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
            selected ? "border-[#5566f6] bg-[#5566f6]" : "border-[#c9cde0] bg-white",
          )}
        >
          {selected ? <span className="size-1.5 rounded-full bg-white" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium text-[#0b1024]">{label}</span>
          <span className="mt-0.5 block text-[12.5px] leading-snug text-[#6f7282]">{hint}</span>
        </span>
      </span>
    </button>
  );
  return (
    <section className="space-y-2" data-testid="observer-sections-field">
      <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
        <Eye className="size-3.5" aria-hidden />
        {t("title")}
      </div>
      <p className="text-[12.5px] leading-snug text-[#6f7282]">{t("hint")}</p>
      <div role="radiogroup" aria-label={t("title")} className="space-y-1.5">
        {option(!custom, t("asRole"), roleList, () => props.onChange(null), "observer-sections-role")}
        {option(custom, t("custom"), t("customHint"), () => props.onChange([...props.roleSections]), "observer-sections-custom")}
      </div>
      {custom ? (
        <ObserverSectionsChecklist
          options={props.options}
          value={props.value ?? []}
          onChange={props.onChange}
          disabled={props.readOnly}
          testId="observer-sections-list"
        />
      ) : null}
    </section>
  );
}
