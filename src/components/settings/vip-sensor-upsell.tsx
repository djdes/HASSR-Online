import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Thermometer } from "lucide-react";

import { fridgesWithoutSensor } from "@/lib/kit-devices.server";
import { hasVipEquipment } from "@/lib/vip-equipment.server";

/**
 * «Холодильники без датчика» на странице оборудования (2026-12-18). На ВИП —
 * «Заказать N датчиков» с заполненной корзиной; без ВИП — датчики входят в
 * ВИП, ссылка на тарифы. Нет таких холодильников — ничего не показываем.
 */
export async function VipSensorUpsell({ organizationId }: { organizationId: string }) {
  const [fridges, vip] = await Promise.all([
    fridgesWithoutSensor(organizationId).catch(() => []),
    hasVipEquipment(organizationId).catch(() => false),
  ]);
  if (fridges.length === 0) return null;
  const t = await getTranslations("settingsUi.vipEquipment");
  const count = Math.min(20, fridges.length);
  return (
    <section
      data-testid="vip-sensor-upsell"
      className="flex flex-col gap-3 rounded-2xl border border-[#5566f6]/20 bg-[#f5f6ff] p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white text-[#5566f6] ring-1 ring-[#dfe3ff]">
          <Thermometer className="size-5" aria-hidden />
        </span>
        <div>
          <div className="text-[14.5px] font-semibold text-[#0b1024]">{t("recommendTitle", { count: fridges.length })}</div>
          <p className="mt-0.5 text-[13px] leading-snug text-[#6f7282]">{vip ? t("upsellVipText") : t("upsellText")}</p>
        </div>
      </div>
      <Link
        href={vip ? `/settings/vip-equipment?sensors=${count}` : "/settings/subscription#tariffs"}
        className="inline-flex h-10 shrink-0 items-center justify-center rounded-2xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white hover:bg-[#4a5bf0]"
      >
        {vip ? t("recommendCta", { count }) : t("upsellCta")}
      </Link>
    </section>
  );
}
