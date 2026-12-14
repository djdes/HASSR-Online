import Link from "next/link";
import { ArrowLeft, FileSpreadsheet, Palette, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { getOrgTemplate, type OrgTemplateKind } from "@/lib/onboarding-templates";
import { ORG_SPHERES } from "@/lib/org-profile";
import { ROOT_ACCOUNT_SPHERES, templateKindForSphere } from "@/lib/root-account";
import { listRecipes } from "@/lib/root-account-recipes.server";

import { CreateAccountForm } from "./create-account-form";

export const dynamic = "force-dynamic";

const APP_URL = (process.env.NEXTAUTH_URL || "https://wesetup.ru").replace(/\/+$/, "");

/**
 * Новый аккаунт от ROOT'а (владелец, 2026-12-10): организация, вход
 * руководителя с паролем, сферы и преднастройки галками, тариф. Только
 * суперадмин платформы — остальным страницы нет (404), как и самой записи.
 */
export default async function NewRootAccountPage() {
  await requireSuperRoot();
  const [t, sphereNames, templateNames, recipes] = await Promise.all([
    getTranslations("rootOrganizationManagement.createAccount"),
    getTranslations("settingsManagement.organizationProfile.form.spheres"),
    getTranslations("settingsUi.quickSetup.kinds"),
    listRecipes(),
  ]);
  // Подписи — здесь, на сервере: словари настроек велики, в браузер их не везём.
  const spheres = ORG_SPHERES.map((sphere) => ({ value: sphere.value, label: sphereNames(sphere.value) }));
  const templates: Partial<Record<OrgTemplateKind, string>> = {};
  for (const sphere of ROOT_ACCOUNT_SPHERES) {
    const kind = templateKindForSphere(sphere);
    if (kind && getOrgTemplate(kind)) templates[kind] = templateNames(`${kind}.label`);
  }

  return (
    <DomainMessagesBoundary namespaces={["rootOrganizationManagement"]}>
      <div className="space-y-5">
        <Link href="/root" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024]">
          <ArrowLeft className="size-4" />
          {t("back")}
        </Link>
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <UserPlus className="size-5" />
          </span>
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("title")}</h1>
            <p className="mt-1 max-w-[680px] text-[14px] leading-relaxed text-[#6f7282]">{t("subtitle")}</p>
            <Link href="/root/organizations/new/bulk" className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]" data-testid="create-account-bulk-link">
              <FileSpreadsheet className="size-4" />
              {t("bulkLink")}
            </Link>
            <Link href="/root/organizations/new/demo" className="ml-2 mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]" data-testid="create-account-demo-link">
              <Palette className="size-4" />
              {t("demoLink")}
            </Link>
          </div>
        </div>
        <CreateAccountForm spheres={spheres} templates={templates} loginUrl={`${APP_URL}/login`} initialRecipes={recipes} />
      </div>
    </DomainMessagesBoundary>
  );
}
