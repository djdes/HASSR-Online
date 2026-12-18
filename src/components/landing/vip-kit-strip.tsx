"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { Check, Minus, Plus, Snowflake } from "lucide-react";

import { DemoRequestButton } from "@/components/public/demo-request-button";
import { formatNumber, type Locale } from "@/i18n/locales";
import {
  DEFAULT_VIP_KIT_PRICES,
  VIP_KIT_ADDONS,
  VIP_KIT_ADDON_MAX,
  VIP_KIT_ITEMS,
  vipKitAddonsTotal,
  type VipKitItemId,
  type VipKitPriceMap,
} from "@/lib/vip-kit";

/**
 * Студийные рендеры устройств комплекта (16.12.2026, GPT image) по фото
 * тех самых моделей: датчик, роутер и планшет — с карточек Ozon, розетка —
 * наш экземпляр. На датчике −18,4 °C, как в плашке; на планшете — наш
 * «Мониторинг».
 */
const PHOTOS: Record<VipKitItemId, { src: string; width: number; height: number }> = {
  router: { src: "/landing/kit/router-3.webp", width: 747, height: 1100 },
  sensor: { src: "/landing/kit/sensor-3.webp", width: 1100, height: 793 },
  socket: { src: "/landing/kit/socket-3.webp", width: 641, height: 1100 },
  tablet: { src: "/landing/kit/tablet-3.webp", width: 1100, height: 672 },
};

/**
 * Раскладка на тёмной «витрине» ВИП в процентах от сцены 2:1. Пропорции
 * примерно как в жизни: планшет 8,7″ — самый крупный, датчик и розетка —
 * на переднем плане. Путь импульса в SVG (viewBox 160×80) идёт от экрана
 * датчика к плашке на экране планшета — «температура сама попадает в журнал».
 */
const STAGE: Record<VipKitItemId, { className: string; z: number }> = {
  tablet: { className: "right-[3%] bottom-[19%] w-[58%]", z: 1 },
  router: { className: "left-[2%] bottom-[9%] w-[27%]", z: 2 },
  sensor: { className: "left-[27%] bottom-[4%] w-[24%]", z: 4 },
  socket: { className: "right-[9%] bottom-[3%] w-[12%]", z: 4 },
};
const PULSE_PATH = "M62 56 C 64 34, 78 24, 91 24";
const PULSE_SECONDS = 4.2;
const EASE = "cubic-bezier(.22,1,.36,1)";

/** Сумма докупки «докручивается» к новому значению; без анимации при reduced motion. */
function useTweenedNumber(value: number) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420;
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = duration ? Math.min(1, (now - began) / duration) : 1;
      const eased = 1 - Math.pow(1 - p, 4);
      const next = Math.round(start + (value - start) * eased);
      from.current = next;
      setShown(next);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Во фоновой вкладке rAF не идёт — итог всё равно должен встать.
    const settle = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      from.current = value;
      setShown(value);
    }, duration + 80);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [value]);
  return shown;
}

export function VipKitStrip({
  vipMonthRub,
  vipYearMonthRub,
  addonPrices = DEFAULT_VIP_KIT_PRICES.sale,
}: {
  vipMonthRub: number;
  vipYearMonthRub: number;
  /** Цены докупки из панели (2026-12-18); без них — по умолчанию. */
  addonPrices?: VipKitPriceMap;
}) {
  const t = useTranslations("landingComponents.vipKit");
  const locale = useLocale() as Locale;
  const [qty, setQty] = useState<Partial<Record<VipKitItemId, number>>>({ sensor: 1 });
  const [focus, setFocus] = useState<VipKitItemId | null>(null);
  const rub = (value: number) => `${formatNumber(locale, value)} ₽`;
  const total = vipKitAddonsTotal(qty, addonPrices);
  const shownTotal = useTweenedNumber(total);
  const chosen = VIP_KIT_ADDONS.filter((addon) => (qty[addon.id] ?? 0) > 0);
  const topic = chosen.length
    ? `${t("topicPrefix")}: ${chosen.map((addon) => `${t(`items.${addon.id}.title`)} × ${qty[addon.id]}`).join(", ")}`
    : t("topicPrefix");
  const reading = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(-18.4).replace("-", "\u2212");

  const change = (id: VipKitItemId, delta: number) =>
    setQty((current) => ({ ...current, [id]: Math.max(0, Math.min(VIP_KIT_ADDON_MAX, (current[id] ?? 0) + delta)) }));

  return (
    <section data-testid="vip-kit" className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <style>{`
        /* Только transform и opacity — их рисует GPU, без перерисовки кадра. */
        @keyframes vipkit-ring { 0%, 44% { opacity: 0; transform: scale(1); }
          50% { opacity: 0.7; transform: scale(1); }
          100% { opacity: 0; transform: scale(1.18, 1.45); } }
        @keyframes vipkit-glow { 0%, 44% { opacity: 0; } 52% { opacity: 1; } 100% { opacity: 0; } }
        @keyframes vipkit-dash { to { stroke-dashoffset: -32; } }
        @media (prefers-reduced-motion: no-preference) {
          .vipkit-ring { animation: vipkit-ring ${PULSE_SECONDS}s cubic-bezier(.22,1,.36,1) infinite; }
          .vipkit-glow { animation: vipkit-glow ${PULSE_SECONDS}s cubic-bezier(.22,1,.36,1) infinite; }
          .vipkit-line { animation: vipkit-dash 3.2s linear infinite; }
        }
      `}</style>

      {/* ВИП-витрина: тёмная, как и положено старшему тарифу; белые устройства на ней светятся. */}
      <div className="relative isolate flex flex-col overflow-hidden rounded-3xl bg-[#0b1024] p-5 text-white sm:p-7">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(70%_55%_at_78%_18%,rgba(85,102,246,0.42),transparent_62%),radial-gradient(55%_45%_at_8%_96%,rgba(85,102,246,0.2),transparent_70%)]"
        />
        <h3 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] [text-wrap:balance]">{t("title")}</h3>
        <p className="mt-1.5 max-w-[48ch] text-[14px] leading-[1.55] text-white/65">{t("lead")}</p>

        <figure aria-label={t("eyebrow")} className="relative -mx-5 mt-4 aspect-[2/1] sm:-mx-7">
          {/* Световое пятно «пола», на котором стоит комплект. */}
          <span
            aria-hidden="true"
            className="absolute inset-x-[4%] bottom-[2%] h-[30%] rounded-[50%] bg-[radial-gradient(closest-side,rgba(160,172,255,0.22),transparent)] blur-md"
          />
          {/* Синяя подсветка кольца датчика. */}
          <span
            aria-hidden="true"
            className="absolute bottom-[1%] left-[26%] z-[3] h-[16%] w-[26%] rounded-[50%] bg-[radial-gradient(closest-side,rgba(90,160,255,0.55),transparent)] blur-lg"
          />
          {VIP_KIT_ITEMS.map((id) => {
            const photo = PHOTOS[id];
            const lit = focus === id;
            const dim = focus !== null && !lit;
            return (
              <Image
                key={id}
                src={photo.src}
                width={photo.width}
                height={photo.height}
                alt={t(`items.${id}.title`)}
                sizes="(min-width: 1024px) 420px, 62vw"
                style={{
                  zIndex: STAGE[id].z,
                  // Один и тот же список фильтров во всех состояниях — браузер плавно
                  // интерполирует: выбранное устройство мягко подсвечивается,
                  // остальные приглушаются, а не гаснут скачком.
                  filter: `brightness(${dim ? 0.55 : lit ? 1.06 : 1}) drop-shadow(0 22px 22px rgba(0,0,0,0.55)) drop-shadow(0 0 28px rgba(124,138,255,${lit ? 0.6 : 0}))`,
                  translate: lit ? "0 -6px" : "0 0",
                  // Inline, а не классом: тема лендинга (`app-theme.css`, вне слоёв)
                  // перебивает утилиты transition-* у всех потомков `.app-shell`.
                  transition: `filter 900ms ${EASE}, translate 900ms ${EASE}`,
                }}
                className={`absolute h-auto select-none will-change-[filter,translate] ${STAGE[id].className}`}
                draggable={false}
              />
            );
          })}

          <svg aria-hidden="true" viewBox="0 0 160 80" className="pointer-events-none absolute inset-0 z-[3] size-full">
            <path
              d={PULSE_PATH}
              fill="none"
              stroke="rgba(165,176,255,0.75)"
              strokeWidth="1.4"
              strokeDasharray="3 5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="vipkit-line"
            />
            {/* Импульс: мягкий ореол и ядро; разгон и торможение по сплайну, а не рывком. */}
            <g className="motion-reduce:hidden">
              <circle r="3.2" fill="url(#vipkit-halo)" />
              <circle r="1.1" fill="#eef0ff" />
              <animateMotion
                dur={`${PULSE_SECONDS}s`}
                repeatCount="indefinite"
                keyPoints="0;1;1"
                keyTimes="0;0.46;1"
                calcMode="spline"
                keySplines="0.45 0 0.2 1; 0 0 1 1"
                path={PULSE_PATH}
              />
              <animate
                attributeName="opacity"
                values="0;1;1;0;0"
                keyTimes="0;0.1;0.4;0.48;1"
                calcMode="spline"
                keySplines="0.4 0 0.2 1; 0 0 1 1; 0.4 0 0.2 1; 0 0 1 1"
                dur={`${PULSE_SECONDS}s`}
                repeatCount="indefinite"
              />
            </g>
            <defs>
              <radialGradient id="vipkit-halo">
                <stop offset="0%" stopColor="#a5b0ff" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#7c8aff" stopOpacity="0" />
              </radialGradient>
            </defs>
          </svg>

          {/* Запись в журнал на экране планшета — в такт импульсу. */}
          <div className="absolute right-[6%] top-[22%] z-[3] flex items-center gap-2 rounded-xl bg-white/95 py-1.5 pl-1.5 pr-3 text-[#0b1024] shadow-[0_10px_30px_-8px_rgba(11,16,36,0.55)] sm:gap-2.5 sm:rounded-2xl sm:py-2 sm:pl-2 sm:pr-3.5">
            {/* Волна от плашки в момент записи и свечение под ней. */}
            <span aria-hidden="true" className="vipkit-glow pointer-events-none absolute -inset-3 -z-10 rounded-[22px] bg-[radial-gradient(closest-side,rgba(124,138,255,0.55),transparent)] opacity-0" />
            <span aria-hidden="true" className="vipkit-ring pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 ring-2 ring-[#a5b0ff]" />
            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-[#5566f6] text-white sm:size-8 sm:rounded-xl">
              <Snowflake className="size-3.5 sm:size-4" aria-hidden="true" />
            </span>
            <span className="leading-tight">
              <span className="block text-[10px] font-medium text-[#6f7282] sm:text-[11.5px]">{t("liveTitle")}</span>
              <span className="flex items-center gap-1 text-[12px] font-semibold tabular-nums sm:text-[14px]">
                {reading} °C
                <Check className="size-3 text-[#16a34a] sm:size-3.5" aria-hidden="true" />
                <span className="hidden text-[11.5px] font-medium text-[#16a34a] sm:inline">{t("liveLogged")}</span>
              </span>
            </span>
          </div>
        </figure>

        <ul onMouseLeave={() => setFocus(null)} className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/10 pt-4 sm:grid-cols-4">
          {VIP_KIT_ITEMS.map((id) => (
            <li key={id} onMouseEnter={() => setFocus(id)} className="cursor-default">
              <span
                style={{ transition: `color 600ms ${EASE}` }}
                className={`block text-[14px] font-semibold leading-snug ${focus === id ? "text-[#a5b0ff]" : "text-white"}`}
              >
                {t(`items.${id}.title`)}
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-[1.4] text-white/55">{t(`items.${id}.included`)}</span>
            </li>
          ))}
        </ul>

        <div aria-hidden="true" className="grow" />
        <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-t border-white/10 pt-5">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-[34px] font-semibold tabular-nums leading-none tracking-[-0.03em]">{rub(vipMonthRub)}</span>
              <span className="text-[14px] text-white/60">{t("perMonth")}</span>
            </div>
            <p className="mt-1.5 text-[13px] text-white/60">{t("yearly", { price: rub(vipYearMonthRub) })}</p>
          </div>
          <p className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[13px] font-medium text-white ring-1 ring-inset ring-white/15">
            <Check className="size-4 shrink-0 text-[#a5b0ff]" aria-hidden="true" />
            {t("included")}
          </p>
        </div>
      </div>

      <div className="flex flex-col rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-7">
        <h3 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#0b1024]">{t("addonsTitle")}</h3>
        <p className="mt-1.5 text-[14px] leading-[1.55] text-[#6f7282]">{t("addonsLead")}</p>
        <ul aria-label={t("addonsEyebrow")} className="mt-4 space-y-2">
          {VIP_KIT_ADDONS.map((addon) => {
            const title = t(`items.${addon.id}.title`);
            const value = qty[addon.id] ?? 0;
            const photo = PHOTOS[addon.id];
            const on = value > 0;
            return (
              <li
                key={addon.id}
                className={`group flex items-center gap-3 rounded-2xl p-2 pr-3 transition-colors duration-300 sm:gap-4 ${on ? "bg-[#f5f6ff]" : "hover:bg-[#fafbff]"}`}
              >
                <span
                  className={`relative flex size-[68px] shrink-0 items-center justify-center rounded-xl transition-colors duration-300 ${
                    on ? "bg-white shadow-[0_6px_18px_-10px_rgba(85,102,246,0.55)]" : "bg-[#f4f5fb]"
                  }`}
                >
                  <Image
                    src={photo.src}
                    width={photo.width}
                    height={photo.height}
                    alt=""
                    sizes="64px"
                    style={{ transition: `scale 600ms ${EASE}` }}
                    className="max-h-[54px] w-auto max-w-[54px] object-contain drop-shadow-[0_6px_6px_rgba(11,16,36,0.16)] group-hover:scale-[1.06]"
                    draggable={false}
                  />
                  {on ? (
                    <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#5566f6] px-1.5 text-[11px] font-semibold tabular-nums text-white ring-2 ring-white">
                      {value}
                    </span>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium leading-snug text-[#0b1024]">{title}</span>
                  <span className="block text-[13px] leading-snug text-[#6f7282]">{t(`items.${addon.id}.addon`)}</span>
                  <span className="mt-1 block text-[14px] font-semibold tabular-nums text-[#0b1024] sm:hidden">{rub(addonPrices[addon.id])}</span>
                </span>
                <span className="hidden shrink-0 text-[15px] font-semibold tabular-nums text-[#0b1024] sm:block">{rub(addonPrices[addon.id])}</span>
                <span className="flex shrink-0 items-center rounded-full bg-white ring-1 ring-inset ring-[#dcdfed]">
                  <button
                    type="button"
                    onClick={() => change(addon.id, -1)}
                    disabled={value === 0}
                    aria-label={t("less", { item: title })}
                    className="flex size-10 items-center justify-center rounded-full text-[#6f7282] transition hover:bg-[#f4f5fb] hover:text-[#5566f6] active:scale-90 disabled:pointer-events-none disabled:opacity-35"
                  >
                    <Minus className="size-4" />
                  </button>
                  <span className="w-6 text-center text-[15px] font-semibold tabular-nums text-[#0b1024]" aria-live="polite">{value}</span>
                  <button
                    type="button"
                    onClick={() => change(addon.id, 1)}
                    disabled={value >= VIP_KIT_ADDON_MAX}
                    aria-label={t("more", { item: title })}
                    className="flex size-10 items-center justify-center rounded-full text-[#6f7282] transition hover:bg-[#f4f5fb] hover:text-[#5566f6] active:scale-90 disabled:pointer-events-none disabled:opacity-35"
                  >
                    <Plus className="size-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>

        <div aria-hidden="true" className="grow" />
        <div className="mt-5 rounded-2xl bg-[#f4f5fb] p-4 sm:p-5">
          {chosen.length ? (
            <ul className="mb-3 space-y-1.5 border-b border-dashed border-[#dcdfed] pb-3 text-[13px] text-[#6f7282]">
              {chosen.map((addon) => (
                <li key={addon.id} className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate">
                    {t(`items.${addon.id}.title`)} × {qty[addon.id]}
                  </span>
                  <span aria-hidden="true" className="flex-1 translate-y-[-3px] border-b border-dotted border-[#c7ccea]" />
                  <span className="shrink-0 tabular-nums text-[#3c4053]">{rub(addonPrices[addon.id] * (qty[addon.id] ?? 0))}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-[13px] text-[#6f7282]">{t("oneTime")}</div>
              <div className="text-[32px] font-semibold tabular-nums leading-tight tracking-[-0.03em] text-[#0b1024]" data-testid="vip-kit-total">
                {rub(shownTotal)}
              </div>
            </div>
            <DemoRequestButton place="vip-kit" variant="primary" topic={topic}>
              {t("cta")}
            </DemoRequestButton>
          </div>
        </div>
      </div>
    </section>
  );
}
