import Link from "next/link";
import { ArrowLeft, Palette } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { demoBrandCards, demoBrandHistoryFrom } from "@/lib/demo-brands";

import { DemoBrandsForm } from "./demo-brands-form";

export const dynamic = "force-dynamic";

const APP_URL = (process.env.NEXTAUTH_URL || "https://wesetup.ru").replace(/\/+$/, "");

/**
 * Демо-организации брендов (владелец, 2026-12-14): «Ваша столовая» … «Ваш
 * салон красоты» — с логотипом и фирменным стилем, двумя объектами,
 * командой своей сферы и журналами за два месяца. Только суперадмин.
 */
export default async function DemoBrandsPage() {
  await requireSuperRoot();
  const t = await getTranslations("rootOrganizationManagement.demoBrands");
  const historyFrom = demoBrandHistoryFrom(new Date()).toISOString().slice(0, 10);

  return (
    <DomainMessagesBoundary namespaces={["rootOrganizationManagement"]}>
      <div className="space-y-5">
        <Link href="/root/organizations/new" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024]">
          <ArrowLeft className="size-4" />
          {t("back")}
        </Link>
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <Palette className="size-5" />
          </span>
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("title")}</h1>
            <p className="mt-1 max-w-[720px] text-[14px] leading-relaxed text-[#6f7282]">{t("subtitle")}</p>
          </div>
        </div>
        <DemoBrandsForm brands={demoBrandCards()} historyFrom={historyFrom} loginUrl={`${APP_URL}/login`} />
      </div>
    </DomainMessagesBoundary>
  );
}
