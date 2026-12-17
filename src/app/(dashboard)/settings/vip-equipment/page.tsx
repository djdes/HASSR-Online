import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Lock, Truck } from "lucide-react";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { VipEquipmentShop } from "@/components/settings/vip-equipment-shop";
import { getActiveOrgId, isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { cdekConfigured } from "@/lib/cdek.server";
import { db } from "@/lib/db";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { hasVipEquipment } from "@/lib/vip-equipment.server";

export const dynamic = "force-dynamic";

/**
 * «Оборудование» (2026-12-17): докупка устройств комплекта ВИП с доставкой
 * СДЭК. Пункт в меню профиля видят только на ВИП; без ВИП здесь — замок со
 * ссылкой на тарифы. Заказывает руководитель (`admin.full`).
 */
export default async function VipEquipmentPage() {
  const t = await getTranslations("settingsUi.vipEquipment");
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) redirect("/dashboard");
  const organizationId = getActiveOrgId(session);
  const [vip, org] = await Promise.all([
    hasVipEquipment(organizationId),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { phone: true, address: true, city: true, balanceRub: true },
    }),
  ]);

  return (
    <DomainMessagesBoundary namespaces={["settingsUi"]}>
      <div className="space-y-5">
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#0b1024] text-white">
            <Truck className="size-5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[clamp(1.75rem,2vw+1rem,2rem)] leading-tight font-semibold tracking-[-0.02em] text-[#0b1024]">
                {t("title")}
              </h1>
              <span className="rounded-full bg-[#eef1ff] px-2.5 py-0.5 text-[12px] font-semibold text-[#3848c7]">{t("vipBadge")}</span>
            </div>
            <p className="mt-1.5 max-w-[680px] text-[14px] leading-relaxed text-[#6f7282]">{t("lead")}</p>
          </div>
        </div>

        {vip ? (
          <VipEquipmentShop
            cdekEnabled={await cdekConfigured()}
            defaultName={session.user.name ?? ""}
            defaultPhone={org?.phone ?? ""}
            defaultCity={org?.city ?? ""}
            defaultAddress={org?.address ?? ""}
            balanceRub={isImpersonating(session) ? null : (org?.balanceRub ?? null)}
          />
        ) : (
          <section
            data-testid="vip-equipment-locked"
            className="flex flex-col gap-4 rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] p-6 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#6f7282] ring-1 ring-[#ececf4]">
                <Lock className="size-5" />
              </span>
              <div>
                <div className="text-[16px] font-semibold text-[#0b1024]">{t("lockedTitle")}</div>
                <p className="mt-1 max-w-[560px] text-[13.5px] leading-[1.55] text-[#6f7282]">{t("lockedText")}</p>
              </div>
            </div>
            <Link
              href="/settings/subscription#tariffs"
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
            >
              {t("lockedCta")}
            </Link>
          </section>
        )}
      </div>
    </DomainMessagesBoundary>
  );
}
