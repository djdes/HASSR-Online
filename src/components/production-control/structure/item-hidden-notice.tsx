"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { PpkItemId } from "@/lib/ppk/structure";
import { normalizePpkLayout, setLayoutItemHidden } from "@/lib/ppk/structure-layout";

const API = "/api/production-control/structure";

async function errorText(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" && body.error ? body.error : fallback;
}

/**
 * Окно или страница пункта, удалённого из программы (spec
 * `ppk-structure-edit-2026-12-04`): данные пункта на месте, кнопка возвращает
 * его в структуру на прежнее место.
 */
export function PpkItemHiddenNotice({ id }: { id: PpkItemId }) {
  const t = useTranslations("productionControl.structureEdit");
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function restore() {
    setBusy(true);
    try {
      // Свежая структура: её могли поменять в другой вкладке, пока окно открыто.
      const current = await fetch(API, { cache: "no-store" });
      if (!current.ok) throw new Error(await errorText(current, t("saveFailed")));
      const { layout } = (await current.json()) as { layout: unknown };
      const response = await fetch(API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layout: setLayoutItemHidden(normalizePpkLayout(layout), id, false) }),
      });
      if (!response.ok) throw new Error(await errorText(response, t("saveFailed")));
      toast.success(t("restored"));
      window.dispatchEvent(new Event("ppk:changed"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t("saveFailed"));
      setBusy(false);
    }
  }

  return (
    <div
      role="status"
      data-ppk-item-hidden={id}
      className="flex flex-col gap-3 rounded-2xl bg-[#fff7e6] px-4 py-3 text-[13.5px] leading-[1.5] text-[#8a5a00] sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="font-medium">{t("hiddenNoticeTitle")}</div>
          <div>{t("hiddenNoticeText")}</div>
        </div>
      </div>
      <button
        type="button"
        onClick={restore}
        disabled={busy}
        data-ppk-item-restore
        className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white/80 px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {t("restoreToProgram")}
      </button>
    </div>
  );
}
