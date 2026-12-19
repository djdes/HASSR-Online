import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Lock, Truck } from "lucide-react";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { VipEquipmentShop } from "@/components/settings/vip-equipment-shop";
import {
  EquipmentDevices,
  EquipmentOrders,
  EquipmentRentals,
  EquipmentReturn,
} from "@/components/settings/vip-equipment/equipment-account";
import { getActiveOrgId, isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { isOfficeBuilding } from "@/lib/building-scope";
import { cdekConfigured } from "@/lib/cdek.server";
import { db } from "@/lib/db";
import { readEquipmentSettings } from "@/lib/equipment-settings.server";
import { listClientRentals } from "@/lib/equipment-rentals.server";
import { listClientShipments } from "@/lib/equipment-shipments.server";
import { fridgesWithoutSensor, listClientDevices, stockCounts } from "@/lib/kit-devices.server";
import { canAdministerOrganization } from "@/lib/role-access";
import { hasVipEquipment } from "@/lib/vip-equipment.server";

export const dynamic = "force-dynamic";

/**
 * «Оборудование» (2026-12-17): докупка устройств комплекта ВИП с доставкой
 * СДЭК. С 2026-12-18 — аренда, посылки на несколько точек, «Мои заказы» с
 * трек-номером, «Мои устройства» с заменой, возврат комплекта после ВИП.
 * Заказ — только на ВИП; заказы, устройства и возврат видны и после него.
 * Заказывает «Администратор» (`canAdministerOrganization`, этап 3) без
 * партнёра: заказ партнёрский прокси отклоняет (P3-R18), как и «Тариф».
 */
export default async function VipEquipmentPage({ searchParams }: { searchParams: Promise<{ sensors?: string }> }) {
  const t = await getTranslations("settingsUi.vipEquipment");
  const session = await requireAuth();
  if (session.user.partnerAccess || !canAdministerOrganization(session.user)) redirect("/dashboard");
  const organizationId = getActiveOrgId(session);
  const params = await searchParams;
  const [vip, org, settings, cdekEnabled, shipments, devices, rentals, buildings] = await Promise.all([
    hasVipEquipment(organizationId),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { phone: true, address: true, city: true, balanceRub: true },
    }),
    readEquipmentSettings(),
    cdekConfigured(),
    listClientShipments(organizationId),
    listClientDevices(organizationId),
    listClientRentals(organizationId),
    db.building.findMany({
      where: { organizationId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, address: true, kind: true },
    }),
  ]);
  const [fridges, stock] = vip
    ? await Promise.all([fridgesWithoutSensor(organizationId), settings.ops.stockTracking ? stockCounts() : Promise.resolve(null)])
    : [[], null];
  const points = buildings.filter((building) => !isOfficeBuilding(building)).map(({ id, name, address }) => ({ id, name, address }));
  const contact = {
    defaultName: session.user.name ?? "",
    defaultPhone: org?.phone ?? "",
    defaultCity: org?.city ?? "",
    defaultAddress: org?.address ?? "",
  };
  const initialSensors = Math.max(0, Math.min(20, Math.floor(Number(params.sensors) || 0)));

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

        <EquipmentReturn devices={devices} cdekEnabled={cdekEnabled} {...contact} />

        {vip ? (
          <VipEquipmentShop
            cdekEnabled={cdekEnabled}
            prices={settings.prices}
            points={points}
            fridges={fridges}
            stock={stock}
            initialSensors={initialSensors}
            {...contact}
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

        <EquipmentOrders shipments={shipments} />
        <EquipmentDevices devices={devices} cdekEnabled={cdekEnabled} {...contact} />
        <EquipmentRentals rentals={rentals} />
      </div>
    </DomainMessagesBoundary>
  );
}
