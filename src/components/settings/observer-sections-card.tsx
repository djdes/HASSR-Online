"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Eye, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ObserverSectionsChecklist } from "@/components/staff/observer-sections-field";

/**
 * Карточка «Наблюдатель» на странице «Роли» (2026-12-16): разделы сайта,
 * которые видят все наблюдатели организации, кроме тех, кому в окне
 * доступа выбраны свои.
 */
export function ObserverSectionsCard(props: {
  options: readonly string[];
  initial: readonly string[];
  defaults: readonly string[];
}) {
  const t = useTranslations("settingsUi.rolePresetsPage.observer");
  const [value, setValue] = useState<string[]>([...props.initial]);
  const [saved, setSaved] = useState<string[]>([...props.initial]);
  const [busy, setBusy] = useState(false);
  const dirty = value.join(",") !== saved.join(",");
  const isDefault = value.join(",") === props.defaults.join(",");

  async function save(sections: string[] | null) {
    setBusy(true);
    try {
      const response = await fetch("/api/settings/role-presets/observer-sections", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload?.sections)) throw new Error(t("saveFailed"));
      setValue(payload.sections);
      setSaved(payload.sections);
      toast.success(t("saved"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-3xl bg-[var(--app-surface)] p-5" data-testid="observer-sections-card">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
          <Eye className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold text-[#0b1024]">{t("title")}</h2>
          <p className="mt-0.5 text-[13px] leading-snug text-[#6f7282]">{t("description")}</p>
        </div>
      </div>
      <ObserverSectionsChecklist
        options={props.options}
        value={value}
        onChange={setValue}
        disabled={busy}
        testId="observer-role-sections"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!isDefault ? (
          <button
            type="button"
            onClick={() => void save(null)}
            disabled={busy}
            className="h-10 rounded-xl bg-[var(--app-veil)] px-4 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-60"
          >
            {t("reset")}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void save(value)}
          disabled={busy || !dirty}
          data-testid="observer-role-sections-save"
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("save")}
        </button>
      </div>
    </section>
  );
}
