"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Minus, Package, Plus, Sparkles, Thermometer, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";

import { formatNumber, type Locale } from "@/i18n/locales";
import { VIP_KIT_ADDON_MAX, VIP_KIT_ADDON_ORDER, type VipKitItemId, type VipKitPriceMap } from "@/lib/vip-kit";
import { cn } from "@/lib/utils";

import { DeliveryPicker, deliveryPayload, emptyDelivery, type DeliveryState } from "./vip-equipment/delivery-picker";

/**
 * «Оборудование» (ВИП): докупка или аренда устройств с доставкой СДЭК
 * (2026-12-17; посылки на несколько точек, аренда, датчики к холодильникам,
 * подсказка «холодильники без датчика», остатки — 2026-12-18). Цены — из
 * панели, сервер пересчитывает сумму сам.
 */

const PHOTOS: Record<VipKitItemId, string> = {
  sensor: "/landing/kit/sensor-3.webp",
  socket: "/landing/kit/socket-3.webp",
  router: "/landing/kit/router-3.webp",
  tablet: "/landing/kit/tablet-3.webp",
};

export type ShopPoint = { id: string; name: string; address: string | null };
export type ShopFridge = { id: string; name: string; buildingId: string | null; buildingName: string | null };

type Parcel = {
  key: number;
  buildingId: string;
  qty: Partial<Record<VipKitItemId, number>>;
  delivery: DeliveryState;
  sensorTargets: string[];
};

let parcelKey = 0;

export function VipEquipmentShop({
  cdekEnabled,
  prices,
  points,
  fridges,
  stock,
  initialSensors,
  defaultName,
  defaultPhone,
  defaultCity,
  defaultAddress,
  balanceRub,
}: {
  cdekEnabled: boolean;
  prices: { sale: VipKitPriceMap; rent: VipKitPriceMap };
  points: ShopPoint[];
  fridges: ShopFridge[];
  /** Остатки на складе; null — учёт остатков выключен. */
  stock: Record<VipKitItemId, number> | null;
  initialSensors: number;
  defaultName: string;
  defaultPhone: string;
  defaultCity: string;
  defaultAddress: string;
  /** null — баланс не показываем (нет прав или «войти как»). */
  balanceRub: number | null;
}) {
  const t = useTranslations("settingsUi.vipEquipment");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const rub = (value: number) => `${formatNumber(locale, value)} ₽`;

  const newParcel = (patch: Partial<Parcel> = {}): Parcel => ({
    key: ++parcelKey,
    buildingId: "",
    qty: {},
    delivery: emptyDelivery(defaultCity, defaultAddress),
    sensorTargets: [],
    ...patch,
  });

  const [mode, setMode] = useState<"buy" | "rent">("buy");
  const [parcels, setParcels] = useState<Parcel[]>(() => [
    newParcel({ qty: { sensor: Math.max(1, initialSensors) }, sensorTargets: fridges.slice(0, Math.max(1, initialSensors)).map((fridge) => fridge.id) }),
  ]);
  const [active, setActive] = useState(0);
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [comment, setComment] = useState("");
  const [payFromBalance, setPayFromBalance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);

  const priceMap = mode === "rent" ? prices.rent : prices.sale;
  const parcel = parcels[Math.min(active, parcels.length - 1)];
  const totals = useMemo(() => {
    const qty: Partial<Record<VipKitItemId, number>> = {};
    for (const entry of parcels) for (const id of VIP_KIT_ADDON_ORDER) qty[id] = (qty[id] ?? 0) + (entry.qty[id] ?? 0);
    const sum = VIP_KIT_ADDON_ORDER.reduce((acc, id) => acc + priceMap[id] * (qty[id] ?? 0), 0);
    return { qty, sum };
  }, [parcels, priceMap]);
  const chosen = VIP_KIT_ADDON_ORDER.filter((id) => (totals.qty[id] ?? 0) > 0);
  const canPayFromBalance = balanceRub !== null && balanceRub > 0;
  const perMonth = mode === "rent" ? ` ${t("perMonth")}` : "";

  const updateParcel = (index: number, patch: Partial<Parcel>) =>
    setParcels((prev) => prev.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));

  const fridgesFor = (entry: Parcel) => (entry.buildingId ? fridges.filter((fridge) => fridge.buildingId === entry.buildingId) : fridges);

  function change(id: VipKitItemId, delta: number) {
    const index = Math.min(active, parcels.length - 1);
    const current = parcels[index];
    const next = Math.max(0, Math.min(VIP_KIT_ADDON_MAX, (current.qty[id] ?? 0) + delta));
    const patch: Partial<Parcel> = { qty: { ...current.qty, [id]: next } };
    if (id === "sensor") {
      const pool = fridgesFor(current).map((fridge) => fridge.id);
      let targets = current.sensorTargets.slice(0, next);
      for (const fridgeId of pool) if (targets.length < next && !targets.includes(fridgeId)) targets = [...targets, fridgeId];
      patch.sensorTargets = targets;
    }
    updateParcel(index, patch);
  }

  /** «Холодильники без датчика»: по посылке на точку, датчики — сразу к ним. */
  function applyRecommendation() {
    const groups = new Map<string, ShopFridge[]>();
    for (const fridge of fridges) groups.set(fridge.buildingId ?? "", [...(groups.get(fridge.buildingId ?? "") ?? []), fridge]);
    if (groups.size > 1 && points.length > 1) {
      const next = [...groups.entries()].map(([buildingId, list]) =>
        newParcel({
          buildingId,
          qty: { sensor: Math.min(VIP_KIT_ADDON_MAX, list.length) },
          sensorTargets: list.slice(0, VIP_KIT_ADDON_MAX).map((fridge) => fridge.id),
          delivery: emptyDelivery(defaultCity, points.find((point) => point.id === buildingId)?.address ?? defaultAddress),
        }),
      );
      setParcels(next);
      setActive(0);
    } else {
      const count = Math.min(VIP_KIT_ADDON_MAX, fridges.length);
      updateParcel(Math.min(active, parcels.length - 1), {
        qty: { ...parcel.qty, sensor: count },
        sensorTargets: fridges.slice(0, count).map((fridge) => fridge.id),
      });
    }
    toast.success(t("recommendApplied"));
  }

  function addParcel() {
    const used = new Set(parcels.map((entry) => entry.buildingId));
    const point = points.find((row) => !used.has(row.id));
    setParcels((prev) => [...prev, newParcel({ buildingId: point?.id ?? "", delivery: emptyDelivery(defaultCity, point?.address ?? defaultAddress) })]);
    setActive(parcels.length);
  }

  function removeParcel(index: number) {
    setParcels((prev) => prev.filter((_, i) => i !== index));
    setActive((prev) => Math.max(0, Math.min(prev, parcels.length - 2)));
  }

  async function submit() {
    if (totals.sum <= 0) {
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
          mode,
          parcels: parcels.map((entry) => ({
            buildingId: entry.buildingId || null,
            items: entry.qty,
            delivery: deliveryPayload(entry.delivery),
            sensorTargets: entry.sensorTargets.slice(0, entry.qty.sensor ?? 0),
          })),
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
        if (data.orderError) toast.message(data.orderError);
      } else {
        toast.success(t("requestSent"));
        if (data?.orderError) toast.message(data.orderError);
      }
      setInvoiceUrl(data?.pdfUrl ?? null);
      setComment("");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const parcelFridges = fridgesFor(parcel);
  const sensorCount = parcel.qty.sensor ?? 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {fridges.length > 0 ? (
          <section
            className="flex flex-col gap-3 rounded-3xl border border-[#5566f6]/25 bg-[#f5f6ff] p-5 sm:flex-row sm:items-center sm:justify-between"
            data-testid="vip-equipment-recommend"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white text-[#5566f6] ring-1 ring-[#dfe3ff]">
                <Thermometer className="size-5" aria-hidden />
              </span>
              <div>
                <div className="text-[14.5px] font-semibold text-[#0b1024]">{t("recommendTitle", { count: fridges.length })}</div>
                <p className="mt-0.5 text-[13px] leading-snug text-[#6f7282]">
                  {fridges
                    .slice(0, 4)
                    .map((fridge) => (fridge.buildingName ? `${fridge.name} (${fridge.buildingName})` : fridge.name))
                    .join(", ")}
                  {fridges.length > 4 ? "…" : ""}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={applyRecommendation}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white hover:bg-[#4a5bf0]"
            >
              <Sparkles className="size-4" aria-hidden />
              {t("recommendCta", { count: Math.min(VIP_KIT_ADDON_MAX, fridges.length) })}
            </button>
          </section>
        ) : null}

        {/* Покупка или аренда */}
        <section className="rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("catalog")}</h2>
            <div className="inline-flex rounded-2xl bg-[#f3f4fa] p-1" role="radiogroup" aria-label={t("catalog")}>
              {(["buy", "rent"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  onClick={() => setMode(value)}
                  data-testid={`vip-equipment-mode-${value}`}
                  className={cn(
                    "h-9 rounded-xl px-4 text-[13.5px] font-medium transition-colors",
                    mode === value ? "bg-white text-[#0b1024] shadow-[0_1px_3px_rgba(11,16,36,0.12)]" : "text-[#6f7282] hover:text-[#0b1024]",
                  )}
                >
                  {value === "buy" ? t("modeBuy") : t("modeRent")}
                </button>
              ))}
            </div>
          </div>
          {mode === "rent" ? <p className="mt-2 text-[13px] leading-snug text-[#6f7282]">{t("rentHint")}</p> : null}

          {parcels.length > 1 || points.length > 1 ? (
            <div className="mt-4 flex flex-wrap items-center gap-2" role="tablist" aria-label={t("parcels")}>
              {parcels.map((entry, index) => {
                const pointName = points.find((point) => point.id === entry.buildingId)?.name;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="tab"
                    aria-selected={index === active}
                    onClick={() => setActive(index)}
                    className={cn(
                      "h-9 rounded-xl border px-3 text-[13px] font-medium transition-colors",
                      index === active ? "border-[#5566f6] bg-[#f5f6ff] text-[#0b1024]" : "border-[#dcdfed] text-[#6f7282] hover:text-[#0b1024]",
                    )}
                  >
                    {t("parcel", { n: String(index + 1) })}
                    {pointName ? ` · ${pointName}` : ""}
                  </button>
                );
              })}
              {points.length > 1 && parcels.length < Math.max(points.length, 1) ? (
                <button
                  type="button"
                  onClick={addParcel}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-dashed border-[#c9cee8] px-3 text-[13px] font-medium text-[#3848c7] hover:bg-[#f5f6ff]"
                  data-testid="vip-equipment-add-parcel"
                >
                  <Plus className="size-3.5" aria-hidden />
                  {t("addParcel")}
                </button>
              ) : null}
            </div>
          ) : null}

          <ul className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="vip-equipment-catalog">
            {VIP_KIT_ADDON_ORDER.map((id) => {
              const count = parcel.qty[id] ?? 0;
              const title = t(`items.${id}.title`);
              const left = stock ? stock[id] - (totals.qty[id] ?? 0) + count : null;
              const soldOut = stock !== null && stock[id] <= 0;
              return (
                <li
                  key={id}
                  className={cn(
                    "flex gap-3 rounded-2xl border p-3 transition-colors",
                    count > 0 ? "border-[#5566f6]/40 bg-[#f7f8ff]" : "border-[#ececf4] bg-white",
                  )}
                >
                  <div className="relative size-[84px] shrink-0 overflow-hidden rounded-xl bg-gradient-to-b from-[#1a2140] to-[#0b1024]">
                    <Image src={PHOTOS[id]} alt="" fill sizes="84px" className="object-contain p-2" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="text-[14.5px] font-semibold leading-tight text-[#0b1024]">{title}</div>
                    <div className="mt-0.5 text-[12.5px] leading-snug text-[#6f7282]">{t(`items.${id}.hint`)}</div>
                    {stock ? (
                      <div className={cn("mt-1 text-[12px]", soldOut ? "text-[#a13a32]" : "text-[#6f7282]")}>
                        {soldOut ? t("outOfStock") : t("stockLeft", { count: String(stock[id]) })}
                      </div>
                    ) : null}
                    <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                      <div className="text-[14px] font-semibold tabular-nums text-[#0b1024]">
                        {rub(priceMap[id])}{" "}
                        <span className="text-[12px] font-normal text-[#6f7282]">{mode === "rent" ? t("perUnitMonth") : t("perUnit")}</span>
                      </div>
                      <div className="inline-flex items-center rounded-xl border border-[#dcdfed] bg-white">
                        <button
                          type="button"
                          aria-label={t("less", { item: title })}
                          disabled={count <= 0}
                          onClick={() => change(id, -1)}
                          className="flex size-8 items-center justify-center rounded-l-xl text-[#3c4053] hover:bg-[#f5f6ff] disabled:opacity-40"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="min-w-[1.75rem] text-center text-[14px] font-semibold tabular-nums" data-testid={`vip-equipment-qty-${id}`}>
                          {count}
                        </span>
                        <button
                          type="button"
                          aria-label={t("more", { item: title })}
                          disabled={count >= VIP_KIT_ADDON_MAX || (left !== null && count >= left)}
                          onClick={() => change(id, 1)}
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

          {sensorCount > 0 && parcelFridges.length > 0 ? (
            <div className="mt-4 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4" data-testid="vip-equipment-targets">
              <div className="text-[13.5px] font-semibold text-[#0b1024]">{t("sensorTargets")}</div>
              <p className="mt-0.5 text-[12.5px] text-[#6f7282]">{t("sensorTargetsHint", { count: sensorCount })}</p>
              <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                {parcelFridges.map((fridge) => {
                  const checked = parcel.sensorTargets.includes(fridge.id);
                  const full = !checked && parcel.sensorTargets.length >= sensorCount;
                  return (
                    <label
                      key={fridge.id}
                      className={cn("flex cursor-pointer items-center gap-2.5 text-[13px] text-[#3c4053]", full && "cursor-not-allowed opacity-50")}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={full}
                        onChange={(event) =>
                          updateParcel(Math.min(active, parcels.length - 1), {
                            sensorTargets: event.target.checked
                              ? [...parcel.sensorTargets, fridge.id]
                              : parcel.sensorTargets.filter((id) => id !== fridge.id),
                          })
                        }
                        className="size-4 accent-[#5566f6]"
                      />
                      {fridge.name}
                      {fridge.buildingName && !parcel.buildingId ? <span className="text-[#9b9fb3]">· {fridge.buildingName}</span> : null}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>

        {/* Доставка СДЭК — для текущей посылки */}
        <section className="rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="size-4.5 text-[#5566f6]" aria-hidden />
              <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">
                {t("delivery")}
                {parcels.length > 1 ? ` · ${t("parcel", { n: String(Math.min(active, parcels.length - 1) + 1) })}` : ""}
              </h2>
            </div>
            {parcels.length > 1 ? (
              <button
                type="button"
                onClick={() => removeParcel(Math.min(active, parcels.length - 1))}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-[12.5px] font-medium text-[#a13a32] hover:bg-[#fff4f2]"
              >
                <Trash2 className="size-3.5" aria-hidden />
                {t("removeParcel")}
              </button>
            ) : null}
          </div>

          {points.length > 0 ? (
            <label className="mt-4 block">
              <span className="mb-1.5 block text-[12px] font-medium text-[#6f7282]">{t("orgPoint")}</span>
              <select
                value={parcel.buildingId}
                onChange={(event) => {
                  const point = points.find((row) => row.id === event.target.value);
                  const index = Math.min(active, parcels.length - 1);
                  updateParcel(index, {
                    buildingId: event.target.value,
                    sensorTargets: [],
                    delivery: point?.address && parcel.delivery.mode === "door" ? { ...parcel.delivery, address: point.address } : parcel.delivery,
                  });
                }}
                className="h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
              >
                <option value="">{t("orgPointAny")}</option>
                {points.map((point) => (
                  <option key={point.id} value={point.id}>
                    {point.name}
                    {point.address ? ` — ${point.address}` : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <div className="mt-4">
            <DeliveryPicker
              key={parcel.key}
              cdekEnabled={cdekEnabled}
              value={parcel.delivery}
              onChange={(delivery) => updateParcel(Math.min(active, parcels.length - 1), { delivery })}
            />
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
              {chosen.map((id) => (
                <li key={id} className="flex items-baseline gap-2">
                  <span className="text-[#3c4053]">
                    {t(`items.${id}.title`)} × {totals.qty[id]}
                  </span>
                  <span className="flex-1 border-b border-dotted border-[#dcdfed]" aria-hidden />
                  <span className="font-medium tabular-nums text-[#0b1024]">{rub(priceMap[id] * (totals.qty[id] ?? 0))}</span>
                </li>
              ))}
              <li className="flex items-baseline gap-2">
                <span className="text-[#3c4053]">{t("deliveryIncluded")}</span>
                <span className="flex-1 border-b border-dotted border-[#dcdfed]" aria-hidden />
                <span className="font-medium text-[#1f9d6b]">{t("included")}</span>
              </li>
              {parcels.length > 1 ? <li className="text-[12.5px] text-[#6f7282]">{t("parcelsCount", { count: parcels.length })}</li> : null}
            </ul>
          )}
          <div className="mt-4 flex items-baseline justify-between border-t border-[#f0f1f7] pt-4">
            <span className="text-[14px] text-[#6f7282]">{mode === "rent" ? t("totalRent") : t("total")}</span>
            <span className="text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-[#0b1024]" data-testid="vip-equipment-total">
              {rub(totals.sum)}
              {perMonth ? <span className="text-[13px] font-normal text-[#6f7282]">{perMonth}</span> : null}
            </span>
          </div>
          {mode === "rent" ? <p className="mt-2 text-[12.5px] leading-snug text-[#6f7282]">{t("rentTotalNote")}</p> : null}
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
            disabled={busy || totals.sum <= 0}
            data-testid="vip-equipment-submit"
            className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Truck className="size-4" />}
            {busy ? t("sending") : mode === "rent" ? t("submitRent") : t("submit")}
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
