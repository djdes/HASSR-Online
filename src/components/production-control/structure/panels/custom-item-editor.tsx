"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { PPK_CUSTOM_TEXT_MAX } from "@/lib/ppk/custom-items";
import { isPpkSaveShortcut } from "@/lib/ppk/unsaved";
import type { PpkCustomItemId } from "@/lib/ppk/structure-layout";
import { PPK_BUTTON_PRIMARY_CLASS, PPK_TEXTAREA_CLASS } from "@/components/production-control/ppk-ui";
import { usePpkUnsavedGuard } from "../unsaved-guard";

/** Дата «Сохранено …» в поясе организации (одинакова на сервере и в браузере); неизвестный пояс — Москва. */
function savedDate(iso: string, locale: string, timeZone: string): string {
  const options = { day: "numeric", month: "long", year: "numeric" } as const;
  try {
    return new Date(iso).toLocaleDateString(locale, { ...options, timeZone });
  } catch {
    return new Date(iso).toLocaleDateString(locale, { ...options, timeZone: "Europe/Moscow" });
  }
}

/**
 * Текст своего пункта (spec `ppk-custom-items-2026-12-04`): большое пустое поле
 * для произвольного текста, «Сохранить», «Сохранено <дата>». Ctrl+S сохраняет,
 * несохранённый текст держит окно и страницу (spec `ppk-improvements-2026-12-05`).
 */
export function CustomItemEditor({
  id,
  initial,
  timeZone,
}: {
  id: PpkCustomItemId;
  initial: { text: string; savedAt: string } | null;
  /** Пояс организации — для даты «Сохранено …». */
  timeZone: string;
}) {
  const t = useTranslations("productionControl.structure");
  const locale = useLocale();
  const [savedText, setSavedText] = useState<string>(initial?.text ?? "");
  const [savedAt, setSavedAt] = useState<string | null>(initial?.savedAt ?? null);
  const [text, setText] = useState<string>(initial?.text ?? "");
  const [saving, setSaving] = useState(false);
  const dirty = text.trim() !== savedText;
  usePpkUnsavedGuard(dirty);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/production-control/structure/items/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body = (await response.json().catch(() => null)) as { text?: string; savedAt?: string; error?: string } | null;
      if (!response.ok || typeof body?.text !== "string") {
        toast.error(body?.error || t("text.saveFailed"));
        return;
      }
      setSavedText(body.text);
      setText(body.text);
      setSavedAt(body.savedAt ?? null);
      toast.success(t("text.saved"));
      window.dispatchEvent(new Event("ppk:changed"));
    } catch {
      toast.error(t("text.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const status = savedText.trim()
    ? savedAt
      ? t("text.statusSaved", { date: savedDate(savedAt, locale, timeZone) })
      : null
    : t("text.statusEmpty");

  return (
    <section className="space-y-3" data-ppk-custom-text={id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("custom.textTitle")}</h3>
        {status ? <span className="text-[12.5px] text-[#6f7282]">{status}</span> : null}
      </div>
      <textarea
        value={text}
        maxLength={PPK_CUSTOM_TEXT_MAX}
        rows={14}
        placeholder={t("text.placeholder")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (!isPpkSaveShortcut(event)) return;
          event.preventDefault();
          if (dirty && !saving) void save();
        }}
        aria-label={t("custom.textTitle")}
        className={`${PPK_TEXTAREA_CLASS} min-h-[260px] text-[14.5px]`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !dirty}
          title={t("saveShortcut")}
          className={PPK_BUTTON_PRIMARY_CLASS}
          data-ppk-custom-save
        >
          {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {t("text.save")}
        </button>
        <span className="text-[12.5px] tabular-nums text-[#9b9fb3]">
          {text.length.toLocaleString(locale)} / {PPK_CUSTOM_TEXT_MAX.toLocaleString(locale)}
        </span>
      </div>
    </section>
  );
}
