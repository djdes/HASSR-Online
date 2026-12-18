"use client";

import { useQrFillCopy } from "@/components/qr-fill/qr-fill-presentation";

import { quickValues } from "@/lib/quick-values";

/** Кнопки быстрого ввода под полем с нормой: нижняя, середина, верхняя. */
export function QuickValues({
  min,
  max,
  value,
  onPick,
  label,
}: {
  min: number | null | undefined;
  max: number | null | undefined;
  value: string;
  onPick: (value: string) => void;
  label?: string;
}) {
  const { t } = useQrFillCopy();
  const values = quickValues(min, max);
  if (values.length === 0) return null;
  const current = value.trim().replace(",", ".");
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={label ?? t("field.quickEntry")}>
      {values.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => onPick(current === item ? "" : item)}
          aria-pressed={current === item}
          className={`inline-flex h-10 min-w-[56px] items-center justify-center rounded-full border px-3.5 text-[16px] font-medium tabular-nums transition-colors duration-150 ${
            current === item
              ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]"
              : "border-[#dcdfed] bg-white text-[#3c4053] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
          }`}
        >
          {item}
        </button>
      ))}
    </div>
  );
}
