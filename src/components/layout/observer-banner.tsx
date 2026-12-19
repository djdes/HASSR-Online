import { Eye } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ObserverWriteNotice } from "@/components/layout/observer-write-notice";
import { CONTROL_GROUP_READ_ONLY_CODE } from "@/lib/control-group-guard";

/**
 * Полоса «только смотрю» (2026-12-16): держится на каждой странице
 * кабинета, пока у человека роль «Наблюдатель» или «Контроль-группа»
 * (этап 3, AC17), — чтобы было понятно, почему кнопки сохранения не
 * срабатывают. Отказ сервера на запись объясняет тост
 * (`ObserverWriteNotice`, 2026-12-17).
 *
 * `variant="mini"` — в оболочке приложения: без `sticky`, чтобы не закрывать
 * верхнюю панель MiniAppShell (как `BillingStaffNotice variant="mini"`).
 */
export async function ObserverBanner({
  kind = "observer",
  variant = "site",
}: {
  kind?: "observer" | "control_group";
  variant?: "site" | "mini";
} = {}) {
  const t = await getTranslations("dashboardUi.observerBanner");
  return (
    <div
      role="status"
      className={
        variant === "mini"
          ? "flex items-center gap-2 bg-[#eef1ff] px-4 py-2.5 text-[13px] font-medium text-[#3848c7]"
          : "sticky top-0 z-40 flex items-center gap-2 bg-[#eef1ff] px-4 py-2.5 text-[13px] font-medium text-[#3848c7] sm:px-6 sm:text-[14px]"
      }
    >
      <Eye className="size-4 shrink-0" aria-hidden="true" />
      {kind === "control_group" ? (
        <>
          <span className="min-w-0 truncate">{t("controlGroupText")}</span>
          <ObserverWriteNotice message={t("controlGroupToast")} codes={[CONTROL_GROUP_READ_ONLY_CODE]} />
        </>
      ) : (
        <>
          <span className="min-w-0 truncate">{t("text")}</span>
          <ObserverWriteNotice message={t("readOnlyToast")} />
        </>
      )}
    </div>
  );
}
