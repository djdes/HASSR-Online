"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Minus, Plug, Plus, Router, Tablet, Thermometer, type LucideIcon } from "lucide-react";

import { DemoRequestButton } from "@/components/public/demo-request-button";
import { formatNumber, type Locale } from "@/i18n/locales";
import { VIP_KIT_ADDONS, VIP_KIT_ADDON_MAX, VIP_KIT_ITEMS, vipKitAddonsTotal, type VipKitItemId } from "@/lib/vip-kit";

const ICONS: Record<VipKitItemId, LucideIcon> = { router: Router, sensor: Thermometer, socket: Plug, tablet: Tablet };

/**
 * Комплект тарифа VIP под колонками тарифов (11.12.2026): что входит в
 * подписку и докупка датчиков счётчиками. Оплаты на месте нет — «Оставить
 * заявку» открывает окно показа, состав докупки уже вписан в «Что важно».
 */
export function VipKitStrip({ vipMonthRub, vipYearMonthRub }: { vipMonthRub: number; vipYearMonthRub: number }) {
  const t = useTranslations("landingComponents.vipKit");
  const locale = useLocale() as Locale;
  const [qty, setQty] = useState<Partial<Record<VipKitItemId, number>>>({ sensor: 1 });
  const rub = (value: number) => `${formatNumber(locale, value)} ₽`;
  const total = vipKitAddonsTotal(qty);
  const chosen = VIP_KIT_ADDONS.filter((addon) => (qty[addon.id] ?? 0) > 0);
  const topic = chosen.length
    ? `${t("topicPrefix")}: ${chosen.map((addon) => `${t(`items.${addon.id}.title`)} × ${qty[addon.id]}`).join(", ")}`
    : t("topicPrefix");

  const change = (id: VipKitItemId, delta: number) =>
    setQty((current) => ({ ...current, [id]: Math.max(0, Math.min(VIP_KIT_ADDON_MAX, (current[id] ?? 0) + delta)) }));

  return (
    <section data-testid="vip-kit" className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
      <div className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-7">
        <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#6f7282]">{t("eyebrow")}</div>
        <div className="mt-1.5 text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</div>
        <p className="mt-1 text-[14px] leading-[1.55] text-[#6f7282]">{t("lead")}</p>
        <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {VIP_KIT_ITEMS.map((id) => {
            const Icon = ICONS[id];
            return (
              <li key={id} className="rounded-2xl bg-[#f5f6ff] p-3 text-center">
                <span className="mx-auto flex size-10 items-center justify-center rounded-xl bg-white text-[#5566f6]">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="mt-2 block text-[14px] font-semibold leading-snug text-[#0b1024]">{t(`items.${id}.title`)}</span>
                <span className="mt-0.5 block text-[12.5px] leading-[1.4] text-[#6f7282]">{t(`items.${id}.included`)}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-5 flex flex-wrap items-baseline gap-x-2">
          <span className="text-[28px] font-semibold tracking-[-0.02em] text-[#0b1024]">{rub(vipMonthRub)}</span>
          <span className="text-[14px] text-[#6f7282]">{t("perMonth")}</span>
        </div>
        <p className="mt-0.5 text-[13px] text-[#6f7282]">{t("yearly", { price: rub(vipYearMonthRub) })}</p>
        <p className="mt-3 inline-flex rounded-full bg-[#5566f6] px-3 py-1 text-[13px] font-medium text-white">{t("included")}</p>
      </div>

      <div className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-7">
        <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#6f7282]">{t("addonsEyebrow")}</div>
        <div className="mt-1.5 text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("addonsTitle")}</div>
        <p className="mt-1 text-[14px] leading-[1.55] text-[#6f7282]">{t("addonsLead")}</p>
        <ul className="mt-3">
          {VIP_KIT_ADDONS.map((addon) => {
            const title = t(`items.${addon.id}.title`);
            const value = qty[addon.id] ?? 0;
            return (
              <li key={addon.id} className="flex items-center gap-3 border-t border-[#ececf4] py-3 first:border-t-0">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium text-[#0b1024]">{title}</span>
                  <span className="block text-[13px] text-[#6f7282]">{t(`items.${addon.id}.addon`)}</span>
                </span>
                <span className="shrink-0 text-[15px] font-semibold text-[#0b1024]">{rub(addon.price)}</span>
                <span className="flex shrink-0 items-center rounded-full border border-[#dcdfed]">
                  <button
                    type="button"
                    onClick={() => change(addon.id, -1)}
                    disabled={value === 0}
                    aria-label={t("less", { item: title })}
                    className="flex size-10 items-center justify-center rounded-full text-[#6f7282] hover:text-[#5566f6] disabled:opacity-40"
                  >
                    <Minus className="size-4" />
                  </button>
                  <span className="w-6 text-center text-[15px] font-semibold tabular-nums text-[#0b1024]" aria-live="polite">{value}</span>
                  <button
                    type="button"
                    onClick={() => change(addon.id, 1)}
                    disabled={value >= VIP_KIT_ADDON_MAX}
                    aria-label={t("more", { item: title })}
                    className="flex size-10 items-center justify-center rounded-full text-[#6f7282] hover:text-[#5566f6] disabled:opacity-40"
                  >
                    <Plus className="size-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex flex-col gap-3 border-t border-[#ececf4] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-[13px] text-[#6f7282]">{t("oneTime")}</div>
            <div className="text-[22px] font-semibold tracking-[-0.01em] text-[#0b1024]" data-testid="vip-kit-total">{rub(total)}</div>
          </div>
          <DemoRequestButton place="vip-kit" variant="primary" topic={topic}>
            {t("cta")}
          </DemoRequestButton>
        </div>
      </div>
    </section>
  );
}
