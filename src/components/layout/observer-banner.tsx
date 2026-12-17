import { Eye } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ObserverWriteNotice } from "@/components/layout/observer-write-notice";

/**
 * Полоса «Режим наблюдателя» (2026-12-16): держится на каждой странице
 * кабинета, пока у человека роль «Наблюдатель», — чтобы было понятно, почему
 * кнопки сохранения не срабатывают. Отказ сервера на запись объясняет тост
 * (`ObserverWriteNotice`, 2026-12-17).
 */
export async function ObserverBanner() {
  const t = await getTranslations("dashboardUi.observerBanner");
  return (
    <div
      role="status"
      className="sticky top-0 z-40 flex items-center gap-2 bg-[#eef1ff] px-4 py-2.5 text-[13px] font-medium text-[#3848c7] sm:px-6 sm:text-[14px]"
    >
      <Eye className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{t("text")}</span>
      <ObserverWriteNotice message={t("readOnlyToast")} />
    </div>
  );
}
