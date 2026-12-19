import { forbidden } from "next/navigation";
import { Eye, Palette } from "lucide-react";

import { requireAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { PageHeader } from "@/components/ui/page-header";
import { ThemeModeControls } from "@/components/theme/theme-quick-switch";
import { WhatsNewToggle } from "@/components/dashboard/whats-new-toggle";
import { ReadabilityControls } from "@/components/view-prefs/readability-controls";
import { db } from "@/lib/db";
import { getTranslations } from "next-intl/server";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

export const dynamic = "force-dynamic";

/**
 * «Внешний вид» — светлая/тёмная тема кабинета.
 *
 * Переключатель раньше жил подменю в меню профиля: на телефоне это был
 * выпадающий список внутри выпадающего списка, и второй уровень уезжал
 * за край экрана. Тема — редкая настройка, её место в настройках.
 * Выбор хранится в аккаунте, поэтому применяется и на телефоне, и на
 * компьютере.
 */
export default async function AppearanceSettingsPage() {
  const t = await getTranslations("settingsManagement.appearance");
  const tView = await getTranslations("common.viewPrefs");
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();

  const me = await db.user
    .findUnique({
      where: { id: session.user.id },
      select: { showWhatsNew: true },
    })
    .catch(() => null);

  return (
    <DomainMessagesBoundary namespaces={["settingsManagement"]}>
    <div className="space-y-5">
      <PageHeader
        title={t("title")}
        description={t("description")}
      />

      <section className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
            <Palette className="size-5" />
          </span>
          <div>
            <div className="text-[15px] font-semibold text-[#0b1024]">{t("theme")}</div>
            <div className="text-[13px] text-[#6f7282]">
              {t("savedToAccount")}
            </div>
          </div>
        </div>

        <ThemeModeControls className="max-w-[420px]" />
      </section>

      {/* «Удобство чтения» — размер текста, контраст, анимация, пояснения.
          Настройка этого устройства (кука), как и тема на нём. */}
      <section
        id="readability"
        className="scroll-mt-24 rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-6"
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
            <Eye className="size-5" />
          </span>
          <div>
            <div className="text-[15px] font-semibold text-[#0b1024]">{tView("title")}</div>
            <div className="text-[13px] text-[#6f7282]">{tView("deviceNote")}</div>
          </div>
        </div>

        <ReadabilityControls className="max-w-[520px]" />
      </section>

      <section className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-6">
        <div className="mb-4">
          <div className="text-[15px] font-semibold text-[#0b1024]">
            {t("whatsNewTitle")}
          </div>
          <div className="mt-0.5 text-[13px] text-[#6f7282]">
            {t("savedToAccount")}
          </div>
        </div>

        <WhatsNewToggle initial={me?.showWhatsNew ?? true} />
      </section>
    </div>
    </DomainMessagesBoundary>
  );
}
