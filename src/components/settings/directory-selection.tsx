"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * Выбор строк справочника чекбоксами (2026-12-11) — общий для любых
 * справочников: точечно по строке и «выбрать все найденные».
 *
 * `available` — id строк, видимых при текущих фильтрах: выбранное, что
 * ушло из фильтра, в счёт не идёт и в действие не попадает.
 */
export function useBulkSelection(available: readonly string[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const availableSet = useMemo(() => new Set(available), [available]);
  const selected = useMemo(() => available.filter((id) => picked.has(id)), [available, picked]);
  const allSelected = available.length > 0 && selected.length === available.length;
  const someSelected = selected.length > 0 && !allSelected;

  const toggle = useCallback((id: string) => {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setPicked((current) => {
      const everyPicked = available.length > 0 && available.every((id) => current.has(id));
      const next = new Set(current);
      for (const id of availableSet) {
        if (everyPicked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, [available, availableSet]);

  const clear = useCallback(() => setPicked(new Set()), []);

  return {
    selected,
    count: selected.length,
    allSelected,
    someSelected,
    isSelected: (id: string) => picked.has(id) && availableSet.has(id),
    toggle,
    toggleAll,
    clear,
  };
}

/** Чекбокс строки справочника; `indeterminate` — «выбрана часть». */
export function SelectionCheckbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      ref={(element) => {
        if (element) element.indeterminate = indeterminate;
      }}
      onChange={onChange}
      className="size-[18px] cursor-pointer rounded accent-[#5566f6] disabled:cursor-not-allowed"
    />
  );
}

/**
 * Панель над таблицей, пока что-то выбрано: «Выбрано N из M», действия и
 * «Снять выделение». Липкая — при длинном списке остаётся на виду.
 */
export function BulkSelectionBar({
  count,
  total,
  onClear,
  children,
  className,
}: {
  count: number;
  total: number;
  onClear: () => void;
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations("settingsProducts.selection");
  if (count === 0) return null;
  return (
    <div
      role="region"
      aria-label={t("label")}
      className={cn(
        "sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 shadow-[0_12px_32px_-24px_rgba(11,16,36,0.45)] backdrop-blur",
        className
      )}
    >
      <span className="text-[14px] font-medium text-[#0b1024]">{t("count", { count: String(count), total: String(total) })}</span>
      <button
        type="button"
        onClick={onClear}
        className="text-[13.5px] font-medium text-[#6f7282] transition-colors duration-150 hover:text-[#0b1024]"
      >
        {t("clear")}
      </button>
      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
