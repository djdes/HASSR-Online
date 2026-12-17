"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Check, Loader2, MapPin, Minus, Package, Plus, Truck } from "lucide-react";
import { toast } from "sonner";

import { formatNumber, type Locale } from "@/i18n/locales";
import { VIP_KIT_ADDON_MAX, VIP_KIT_ADDONS, vipKitAddonsTotal, type VipKitItemId } from "@/lib/vip-kit";
import { cn } from "@/lib/utils";

/**
 * «Оборудование» (ВИП, 2026-12-17): докупка устройств комплекта с доставкой
 * СДЭК. Цены — `VIP_KIT_ADDONS` (×3 от розницы, доставка и настройка в цене),
 * сервер пересчитывает сумму сам. Город и пункт выдачи — из API СДЭК, если
 * ключи заданы; иначе — текстом, менеджер оформит накладную вручную.
 */

const PHOTOS: Record<VipKitItemId, string> = {
  sensor: "/landing/kit/sensor-3.webp",
  socket: "/landing/kit/socket-3.webp",
  router: "/landing/kit/router-3.webp",
  tablet: "/landing/kit/tablet-3.webp",
};

type City = { code: number; name: string };
type Point = { code: string; name: string; address: string; workTime: string | null };

export function VipEquipmentShop({
  cdekEnabled,
  defaultName,
  defaultPhone,
  defaultCity,
  defaultAddress,
  balanceRub,
}: {
  cdekEnabled: boolean;
  defaultName: string;
  defaultPhone: string;
  defaultCity: string;
  defaultAddress: string;
  /** null — баланс не показываем (нет прав или «войти как»). */
  balanceRub: number | null;
}) {
  const t = useTranslations("settingsUi.vipEquipment");
  const locale = useLocale() as Locale;
  const rub = (value: number) => `${formatNumber(locale, value)} ₽`;

  const [qty, setQty] = useState<Partial<Record<VipKitItemId, number>>>({ sensor: 1 });
  const total = useMemo(() => vipKitAddonsTotal(qty), [qty]);
  const chosen = VIP_KIT_ADDONS.filter((addon) => (qty[addon.id] ?? 0) > 0);

  const [mode, setMode] = useState<"pvz" | "door">("pvz");
  const [cityText, setCityText] = useState(defaultCity);
  const [city, setCity] = useState<City | null>(null);
  const [suggestions, setSuggestions] = useState<City[]>([]);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [pointCode, setPointCode] = useState("");
  const [pointText, setPointText] = useState("");
  const [address, setAddress] = useState(defaultAddress);
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [comment, setComment] = useState("");
  const [payFromBalance, setPayFromBalance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Подсказка города СДЭК: с задержкой, только пока город не выбран из списка.
  useEffect(() => {
    if (!cdekEnabled || city || cityText.trim().length < 2) return;
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    const controller = new AbortController();
    suggestTimer.current = setTimeout(() => {
      fetch(`/api/equipment/cdek/cities?q=${encodeURIComponent(cityText.trim())}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((data: { cities?: City[] }) => setSuggestions(data.cities ?? []))
        .catch(() => undefined);
    }, 250);
    return () => {
      controller.abort();
      if (suggestTimer.current) clearTimeout(suggestTimer.current);
    };
  }, [cdekEnabled, city, cityText]);

  function chooseCity(next: City) {
    setCity(next);
    setCityText(next.name);
    setSuggestions([]);
    setPointCode("");
    setPoints(null);
    setPointsLoading(true);
    fetch(`/api/equipment/cdek/points?city=${next.code}`)
      .then((response) => response.json())
      .then((data: { points?: Point[] }) => setPoints(data.points ?? []))
      .catch(() => setPoints([]))
      .finally(() => setPointsLoading(false));
  }

  const change = (id: VipKitItemId, delta: number) =>
    setQty((prev) => ({ ...prev, [id]: Math.max(0, Math.min(VIP_KIT_ADDON_MAX, (prev[id] ?? 0) + delta)) }));

  const selectedPoint = points?.find((point) => point.code === pointCode) ?? null;
  const usePointList = cdekEnabled && city !== null && (points?.length ?? 0) > 0;
  const canPayFromBalance = balanceRub !== null && balanceRub > 0;

  async function submit() {
    if (total <= 0) {
      toast.error(t("chooseSomething"));
      return;
    }
    setBusy(true);
    setInvoiceUrl(null);
    try {
      const response = await fetch("/api/equipment/vip-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: qty,
          delivery: {
            mode,
            city: cityText,
            cityCode: city?.code ?? null,
            pointCode: mode === "pvz" && usePointList ? pointCode || null : null,
            pointAddress:
              mode === "pvz" ? (usePointList ? (selectedPoint ? `${selectedPoint.name}, ${selectedPoint.address}` : null) : pointText) : null,
            address: mode === "door" ? address : null,
          },
          contactName: name,
          contactPhone: phone,
          comment,
          payFromBalance: canPayFromBalance && payFromBalance,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        orderId?: number | null;
        toInvoiceRub?: number;
        pdfUrl?: string | null;
        orderError?: string | null;
      } | null;
      if (!response.ok) throw new Error(data?.error ?? t("failed"));
      if (data?.orderId) {
        toast.success(
          (data.toInvoiceRub ?? 0) > 0
            ? t("orderInvoiced", { id: String(data.orderId), amount: rub(data.toInvoiceRub ?? 0) })
            : t("orderPaid", { id: String(data.orderId) }),
        );
      } else {
        toast.success(t("requestSent"));
        if (data?.orderError) toast.message(data.orderError);
      }
      setInvoiceUrl(data?.pdfUrl ?? null);
      setComment("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {/* Каталог */}
        <section className="rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("catalog")}</h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="vip-equipment-catalog">
            {VIP_KIT_ADDONS.map((addon) => {
              const count = qty[addon.id] ?? 0;
              const title = t(`items.${addon.id}.title`);
              return (
                <li
                  key={addon.id}
                  className={cn(
                    "flex gap-3 rounded-2xl border p-3 transition-colors",
                    count > 0 ? "border-[#5566f6]/40 bg-[#f7f8ff]" : "border-[#ececf4] bg-white",
                  )}
                >
                  <div className="relative size-[84px] shrink-0 overflow-hidden rounded-xl bg-gradient-to-b from-[#1a2140] to-[#0b1024]">
                    <Image src={PHOTOS[addon.id]} alt="" fill sizes="84px" className="object-contain p-2" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="text-[14.5px] font-semibold leading-tight text-[#0b1024]">{title}</div>
                    <div className="mt-0.5 text-[12.5px] leading-snug text-[#6f7282]">{t(`items.${addon.id}.hint`)}</div>
                    <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                      <div className="text-[14px] font-semibold tabular-nums text-[#0b1024]">
                        {rub(addon.price)} <span className="text-[12px] font-normal text-[#6f7282]">{t("perUnit")}</span>
                      </div>
                      <div className="inline-flex items-center rounded-xl border border-[#dcdfed] bg-white">
                        <button
                          type="button"
                          aria-label={t("less", { item: title })}
                          disabled={count <= 0}
                          onClick={() => change(addon.id, -1)}
                          className="flex size-8 items-center justify-center rounded-l-xl text-[#3c4053] hover:bg-[#f5f6ff] disabled:opacity-40"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="min-w-[1.75rem] text-center text-[14px] font-semibold tabular-nums" data-testid={`vip-equipment-qty-${addon.id}`}>
                          {count}
                        </span>
                        <button
                          type="button"
                          aria-label={t("more", { item: title })}
                          disabled={count >= VIP_KIT_ADDON_MAX}
                          onClick={() => change(addon.id, 1)}
                          className="flex size-8 items-center justify-center rounded-r-xl text-[#3c4053] hover:bg-[#f5f6ff] disabled:opacity-40"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Доставка СДЭК */}
        <section className="rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6">
          <div className="flex items-center gap-2">
            <Truck className="size-4.5 text-[#5566f6]" aria-hidden />
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("delivery")}</h2>
          </div>
          <div className="mt-4 inline-flex rounded-2xl bg-[#f3f4fa] p-1" role="radiogroup" aria-label={t("delivery")}>
            {(["pvz", "door"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  "h-9 rounded-xl px-4 text-[13.5px] font-medium transition-colors",
                  mode === value ? "bg-white text-[#0b1024] shadow-[0_1px_3px_rgba(11,16,36,0.12)]" : "text-[#6f7282] hover:text-[#0b1024]",
                )}
              >
                {value === "pvz" ? t("modePvz") : t("modeDoor")}
              </button>
            ))}
          </div>

          <div className="mt-4 grid gap-3">
            <Field label={t("city")}>
              <div className="relative">
                <input
                  value={cityText}
                  onChange={(event) => {
                    setCityText(event.target.value);
                    if (city) {
                      setCity(null);
                      setPoints(null);
                      setPointCode("");
                    }
                  }}
                  placeholder={t("cityPlaceholder")}
                  autoComplete="address-level2"
                  className={inputClass}
                  data-testid="vip-equipment-city"
                />
                {city ? <Check className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-[#1f9d6b]" aria-hidden /> : null}
                {suggestions.length > 0 && !city ? (
                  <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-2xl border border-[#ececf4] bg-white p-1 shadow-[0_18px_48px_-16px_rgba(11,16,36,0.28)]">
                    {suggestions.map((option) => (
                      <li key={option.code}>
                        <button
                          type="button"
                          onClick={() => chooseCity(option)}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0b1024] hover:bg-[#f5f6ff]"
                        >
                          <MapPin className="size-3.5 shrink-0 text-[#9b9fb3]" aria-hidden />
                          {option.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </Field>

            {mode === "pvz" ? (
              usePointList ? (
                <Field label={t("point")}>
                  <select value={pointCode} onChange={(event) => setPointCode(event.target.value)} className={inputClass} data-testid="vip-equipment-point">
                    <option value="">{t("pointPlaceholder")}</option>
                    {points!.map((point) => (
                      <option key={point.code} value={point.code}>
                        {point.address} · {point.name}
                      </option>
                    ))}
                  </select>
                  {selectedPoint?.workTime ? <p className="mt-1.5 text-[12px] text-[#6f7282]">{selectedPoint.workTime}</p> : null}
                </Field>
              ) : pointsLoading ? (
                <p className="flex items-center gap-2 text-[13px] text-[#6f7282]">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden /> {t("pointsLoading")}
                </p>
              ) : (
                <Field label={t("pointManual")}>
                  <input value={pointText} onChange={(event) => setPointText(event.target.value)} className={inputClass} />
                  {cdekEnabled && city && points?.length === 0 ? <p className="mt-1.5 text-[12px] text-[#b4541a]">{t("pointsEmpty")}</p> : null}
                </Field>
              )
            ) : (
              <Field label={t("address")}>
                <input value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="street-address" className={inputClass} />
              </Field>
            )}
            {cdekEnabled ? null : <p className="text-[12.5px] leading-snug text-[#6f7282]">{t("manualHint")}</p>}
          </div>

          <h3 className="mt-6 text-[14px] font-semibold text-[#0b1024]">{t("contacts")}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t("contactName")}>
              <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" className={inputClass} />
            </Field>
            <Field label={t("contactPhone")}>
              <input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" inputMode="tel" className={inputClass} />
            </Field>
            <Field label={t("comment")} wide>
              <textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={2} className={cn(inputClass, "h-auto py-2.5")} />
            </Field>
          </div>
        </section>
      </div>

      {/* Итог */}
      <aside className="lg:sticky lg:top-24 lg:self-start">
        <section className="rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6" data-testid="vip-equipment-summary">
          <div className="flex items-center gap-2">
            <Package className="size-4.5 text-[#5566f6]" aria-hidden />
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("summary")}</h2>
          </div>
          {chosen.length === 0 ? (
            <p className="mt-4 text-[13.5px] text-[#6f7282]">{t("empty")}</p>
          ) : (
            <ul className="mt-4 space-y-2 text-[13.5px]">
              {chosen.map((addon) => (
                <li key={addon.id} className="flex items-baseline gap-2">
                  <span className="text-[#3c4053]">
                    {t(`items.${addon.id}.title`)} × {qty[addon.id]}
                  </span>
                  <span className="flex-1 border-b border-dotted border-[#dcdfed]" aria-hidden />
                  <span className="font-medium tabular-nums text-[#0b1024]">{rub(addon.price * (qty[addon.id] ?? 0))}</span>
                </li>
              ))}
              <li className="flex items-baseline gap-2">
                <span className="text-[#3c4053]">{t("deliveryIncluded")}</span>
                <span className="flex-1 border-b border-dotted border-[#dcdfed]" aria-hidden />
                <span className="font-medium text-[#1f9d6b]">{t("included")}</span>
              </li>
            </ul>
          )}
          <div className="mt-4 flex items-baseline justify-between border-t border-[#f0f1f7] pt-4">
            <span className="text-[14px] text-[#6f7282]">{t("total")}</span>
            <span className="text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-[#0b1024]" data-testid="vip-equipment-total">
              {rub(total)}
            </span>
          </div>
          {canPayFromBalance ? (
            <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-[13.5px] text-[#3c4053]">
              <input
                type="checkbox"
                checked={payFromBalance}
                onChange={(event) => setPayFromBalance(event.target.checked)}
                className="size-4 accent-[#5566f6]"
              />
              {t("payFromBalance", { amount: rub(balanceRub!) })}
            </label>
          ) : null}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || total <= 0}
            data-testid="vip-equipment-submit"
            className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Truck className="size-4" />}
            {busy ? t("sending") : t("submit")}
          </button>
          {invoiceUrl ? (
            <Link
              href={invoiceUrl}
              target="_blank"
              prefetch={false}
              className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-2xl border border-[#dcdfed] text-[14px] font-medium text-[#0b1024] hover:bg-[#f5f6ff]"
            >
              {t("openInvoice")}
            </Link>
          ) : null}
        </section>
      </aside>
    </div>
  );
}

const inputClass =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("block", wide && "sm:col-span-2")}>
      <span className="mb-1.5 block text-[12px] font-medium text-[#6f7282]">{label}</span>
      {children}
    </label>
  );
}

/** Карточка на странице тарифа ВИП: ссылка на «Оборудование». */
export function VipEquipmentCard() {
  const t = useTranslations("settingsUi.vipEquipment");
  return (
    <section
      data-testid="vip-equipment-card"
      className="flex flex-col gap-4 overflow-hidden rounded-3xl bg-[#0b1024] p-6 text-white sm:flex-row sm:items-center sm:justify-between md:p-7"
    >
      <div className="flex items-center gap-4">
        <div className="relative hidden size-20 shrink-0 sm:block">
          <Image src={PHOTOS.sensor} alt="" fill sizes="80px" className="object-contain" />
        </div>
        <div>
          <div className="text-[17px] font-semibold tracking-[-0.01em]">{t("cardTitle")}</div>
          <p className="mt-1 max-w-[560px] text-[13.5px] leading-[1.55] text-white/65">{t("cardText")}</p>
        </div>
      </div>
      <Link
        href="/settings/vip-equipment"
        className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white px-5 text-[14px] font-medium text-[#0b1024] transition-colors hover:bg-[#eef1ff]"
      >
        <Truck className="size-4" aria-hidden />
        {t("cardCta")}
      </Link>
    </section>
  );
}
