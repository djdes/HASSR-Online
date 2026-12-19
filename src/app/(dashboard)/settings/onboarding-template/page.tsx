import { MoreText } from "@/components/ui/more-text";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { ORG_TEMPLATES, parseQuickSetupDone } from "@/lib/onboarding-templates";
import { OnboardingTemplateClient } from "@/components/settings/onboarding-template-client";
import { PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

export default async function OnboardingTemplatePage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string | string[] }>;
}) {
  const t = await getTranslations("settingsUi.onboardingTemplatePage");
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();
  // Итог «Применить» из адреса: переживает новую область данных (первая
  // настройка включает точки, и страница монтируется заново).
  const initialResult = parseQuickSetupDone((await searchParams).done);

  return (
    <div className="space-y-5">
      {/* Тёмный hero снят: он занимал первый экран и повторял название
          раздела из хлебных крошек PageNav. Строка-заголовок даёт то же
          объяснение, а карточки шаблонов видны сразу. */}
      <PageHeader
        title={t("title")}
        description={<MoreText text={t("description")} />}
      />

      <OnboardingTemplateClient templates={ORG_TEMPLATES} initialResult={initialResult} />
    </div>
  );
}
