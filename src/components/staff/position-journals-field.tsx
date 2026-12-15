"use client";

import { useTranslations } from "next-intl";
import { JournalMultiSelect, type JournalOption } from "@/components/staff/journal-multi-select";

/**
 * Выбор журналов в окне должности (2026-12-15): поиск, готовые наборы,
 * «Выбрать все» и «Снять все». Люди с этой должностью видят только
 * отмеченные журналы. `unset` — должность ещё ни разу не настраивали:
 * сейчас её люди видят все журналы, об этом пишем над списком.
 */
export function PositionJournalsField({
  options,
  value,
  onChange,
  unset = false,
  disabled = false,
}: {
  options: JournalOption[];
  value: string[];
  onChange: (next: string[]) => void;
  unset?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("staffManagement.positionJournals");
  return (
    <fieldset className="space-y-2" data-testid="position-journals-field">
      <legend className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">{t("title")}</legend>
      <p className="text-[12px] leading-snug text-[#6f7282]">{unset ? t("unsetField") : t("fieldHint")}</p>
      <JournalMultiSelect options={options} value={value} onChange={onChange} disabled={disabled} />
    </fieldset>
  );
}
