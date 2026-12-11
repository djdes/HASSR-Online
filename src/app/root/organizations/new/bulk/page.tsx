import Link from "next/link";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { ORG_SPHERES } from "@/lib/org-profile";

import { BulkCreateForm } from "./bulk-create-form";

export const dynamic = "force-dynamic";

const APP_URL = (process.env.NEXTAUTH_URL || "https://wesetup.ru").replace(/\/+$/, "");

/**
 * Аккаунты списком из Excel/CSV (владелец, 2026-12-11): сеть или партнёр
 * присылает таблицу — ROOT создаёт все кабинеты разом. Только суперадмин.
 */
export default async function BulkCreateAccountsPage() {
  await requireSuperRoot();
  const [t, sphereNames] = await Promise.all([
    getTranslations("rootOrganizationManagement.bulkCreate"),
    getTranslations("settingsManagement.organizationProfile.form.spheres"),
  ]);
  const spheres = ORG_SPHERES.map((sphere) => ({ value: sphere.value, label: sphereNames(sphere.value) }));

  return (
    <DomainMessagesBoundary namespaces={["rootOrganizationManagement"]}>
      <div className="space-y-5">
        <Link href="/root/organizations/new" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024]">
          <ArrowLeft className="size-4" />
          {t("back")}
        </Link>
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <FileSpreadsheet className="size-5" />
          </span>
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("title")}</h1>
            <p className="mt-1 max-w-[680px] text-[14px] leading-relaxed text-[#6f7282]">{t("subtitle")}</p>
          </div>
        </div>
        <BulkCreateForm spheres={spheres} loginUrl={`${APP_URL}/login`} />
      </div>
    </DomainMessagesBoundary>
  );
}
