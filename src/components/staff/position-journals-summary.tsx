"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Settings2 } from "lucide-react";
import { DEFAULT_POSITION_JOURNAL_CODES, isPositionJournalsAuto, positionJournalsPreview } from "@/lib/position-journals";

export type PositionJournalsSummaryPosition = {
  id: string;
  name: string;
  categoryKey: string;
  /**
   * Журналы должности; пусто — не настроены (люди видят все). Нет поля —
   * список не загружали (окно из журнала берёт должности из `GET
   * /api/positions`): строку не показываем, чтобы не написать неправду.
   */
  journalCodes?: string[];
  /**
   * «Автоматически выдавать доступ ко всем журналам» (2026-12-16). Нет поля —
   * как у старой должности: «авто», пока у неё нет журналов.
   */
  journalsAuto?: boolean | null;
};

/**
 * Строка «Журналы должности: …» под выбором должности в окнах сотрудника
 * (2026-12-15): журналы человека берутся из должности, а «Настроить» сразу
 * открывает окно этой должности. Комиссии журналы не нужны — ничего.
 *
 * `journalNames` — включённые журналы организации (код → название); у новой,
 * ещё не созданной должности (`isNew`) показываем журналы, которые она
 * получит по умолчанию.
 */
export function PositionJournalsSummary({
  position,
  journalNames,
  canEdit,
  isNew = false,
}: {
  position: PositionJournalsSummaryPosition | null;
  journalNames: Record<string, string>;
  canEdit: boolean;
  isNew?: boolean;
}) {
  const t = useTranslations("staffManagement.positionJournals");
  const tNames = useTranslations("journals.names");
  if (!position || position.categoryKey === "commission") return null;
  const nameOf = (code: string) => (tNames.has(code as never) ? tNames(code as never) : journalNames[code] ?? code);

  if (isNew) {
    const codes = DEFAULT_POSITION_JOURNAL_CODES.filter((code) => code in journalNames);
    if (codes.length === 0) return null;
    const { names } = positionJournalsPreview(codes, nameOf, codes.length);
    return (
      <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[12.5px] leading-snug text-[#6f7282]" data-testid="position-journals-summary">
        {t("newPosition", { names: names.join(", ") })}
      </p>
    );
  }

  if (!position.journalCodes) return null;
  const auto = isPositionJournalsAuto(position.journalsAuto, position.journalCodes.length);
  // Выключенные в организации журналы не показываем — их никто не видит. Но
  // «не выбраны» — только когда у должности журналов нет совсем.
  const configured = position.journalCodes;
  const enabled = configured.filter((code) => code in journalNames);
  const codes = enabled.length > 0 ? enabled : configured;
  const { names, more } = positionJournalsPreview(codes, nameOf);
  return (
    <div className="rounded-2xl bg-[var(--app-veil)] px-4 py-3" data-testid="position-journals-summary">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">{t("title")}</div>
          {auto ? (
            <p className="mt-1 text-[#0b1024]" data-testid="position-journals-auto-summary">{t("autoSummary")}</p>
          ) : codes.length === 0 ? (
            <p className="mt-1 text-[#6f7282]">{t("defaultJournals")}</p>
          ) : (
            <p className="mt-1 text-[#0b1024] [overflow-wrap:anywhere]">
              {names.join(", ")}
              {more > 0 ? <span className="text-[#6f7282]"> {t("more", { count: String(more) })}</span> : null}
            </p>
          )}
          {position.categoryKey === "management" ? <p className="mt-1 text-[#6f7282]">{t("management")}</p> : null}
        </div>
        {canEdit && position.id ? (
          <Link
            href={`/settings/positions?edit=${encodeURIComponent(position.id)}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2 py-1 text-[12.5px] font-medium text-[#5566f6] transition-colors hover:bg-[var(--app-veil-hover)] hover:text-[#3848c7]"
            data-testid="position-journals-configure"
          >
            <Settings2 className="size-3.5" />
            {t("configure")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
