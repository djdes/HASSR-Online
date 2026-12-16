"use client";

import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { JournalMultiSelect, type JournalOption } from "@/components/staff/journal-multi-select";
import { positionJournalsPreview } from "@/lib/position-journals";

/**
 * Выбор журналов в окне должности (2026-12-15): поиск, готовые наборы,
 * «Выбрать все» и «Снять все». Люди с этой должностью видят только
 * отмеченные журналы.
 *
 * Над списком — «Автоматически выдавать доступ ко всем журналам, включая
 * новые» (2026-12-16): включён — все журналы отмечены и заперты; выключили —
 * все остаются отмеченными, лишние человек снимает сам.
 */
export function PositionJournalsField({
  options,
  value,
  onChange,
  auto,
  onAutoChange,
  disabled = false,
}: {
  options: JournalOption[];
  value: string[];
  onChange: (next: string[]) => void;
  auto: boolean;
  onAutoChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("staffManagement.positionJournals");
  const tJournal = useTranslations("journals.names");
  const allCodes = options.map((item) => item.code);
  // Отмеченные — названиями над списком: гигиена и медкнижки стоят в нём
  // не первыми, и без этой строки отметки по умолчанию видны только после
  // прокрутки.
  const byCode = new Map(options.map((item) => [item.code, item.name]));
  const picked = positionJournalsPreview(
    value.filter((code) => byCode.has(code)),
    (code) => (tJournal.has(code as never) ? tJournal(code as never) : byCode.get(code) ?? code)
  );
  function toggleAuto(next: boolean) {
    onAutoChange(next);
    // Выключили — все журналы остаются отмеченными, лишние снимают сами.
    if (!next) onChange(allCodes);
  }
  return (
    <fieldset className="space-y-2" data-testid="position-journals-field">
      <legend className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">{t("title")}</legend>
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 transition-colors hover:bg-[var(--app-veil-hover)]">
        <Checkbox
          checked={auto}
          onCheckedChange={(next) => toggleAuto(next === true)}
          disabled={disabled}
          className="mt-0.5"
          data-testid="position-journals-auto"
        />
        <span className="min-w-0 text-[13.5px] font-medium leading-snug text-[#0b1024]">{t("auto")}</span>
      </label>
      <p className="text-[12px] leading-snug text-[#6f7282]">{auto ? t("autoHint") : t("fieldHint")}</p>
      {!auto && picked.names.length > 0 ? (
        <p data-testid="position-journals-picked" className="text-[13px] leading-snug text-[#0b1024]">
          {t("picked", { names: picked.names.join(", ") })}
          {picked.more > 0 ? ` ${t("more", { count: String(picked.more) })}` : null}
        </p>
      ) : null}
      <JournalMultiSelect options={options} value={auto ? allCodes : value} onChange={onChange} disabled={disabled || auto} />
    </fieldset>
  );
}
