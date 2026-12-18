"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Clock, Loader2, Map as MapIcon, MapPin, Search } from "lucide-react";

import { cn } from "@/lib/utils";

import { PvzMap } from "./pvz-map";

/**
 * Доставка СДЭК (2026-12-18): город с подсказкой, пункт выдачи — список с
 * поиском и карта, или адрес для курьера; срок доставки по калькулятору
 * СДЭК. Один компонент на заказ (по посылке на точку), замену и возврат.
 */

export type City = { code: number; name: string };
export type Point = { code: string; name: string; address: string; workTime: string | null; lat: number | null; lon: number | null };

export type DeliveryState = {
  mode: "pvz" | "door";
  cityText: string;
  city: City | null;
  pointCode: string;
  pointLabel: string;
  pointText: string;
  address: string;
};

export function emptyDelivery(city = "", address = ""): DeliveryState {
  return { mode: "pvz", cityText: city, city: null, pointCode: "", pointLabel: "", pointText: "", address };
}

/** Тело `delivery` для API. */
export function deliveryPayload(state: DeliveryState) {
  const usesList = Boolean(state.city && state.pointCode);
  return {
    mode: state.mode,
    city: state.cityText.trim(),
    cityCode: state.city?.code ?? null,
    pointCode: state.mode === "pvz" && usesList ? state.pointCode : null,
    pointAddress: state.mode === "pvz" ? (usesList ? state.pointLabel : state.pointText.trim()) || null : null,
    address: state.mode === "door" ? state.address.trim() || null : null,
  };
}

const inputClass =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

export function DeliveryPicker({
  cdekEnabled,
  value,
  onChange,
  pvzOnly = false,
  testId = "vip-equipment",
}: {
  cdekEnabled: boolean;
  value: DeliveryState;
  onChange: (next: DeliveryState) => void;
  pvzOnly?: boolean;
  testId?: string;
}) {
  const t = useTranslations("settingsUi.vipEquipment");
  const [suggestions, setSuggestions] = useState<City[]>([]);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [period, setPeriod] = useState<{ min: number; max: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const set = (patch: Partial<DeliveryState>) => onChange({ ...valueRef.current, ...patch });
  const mode = pvzOnly ? "pvz" : value.mode;

  // Подсказка города: с задержкой, пока город не выбран из списка.
  useEffect(() => {
    if (!cdekEnabled || value.city || value.cityText.trim().length < 2) return;
    if (timer.current) clearTimeout(timer.current);
    const controller = new AbortController();
    timer.current = setTimeout(() => {
      fetch(`/api/equipment/cdek/cities?q=${encodeURIComponent(value.cityText.trim())}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((data: { cities?: City[] }) => setSuggestions(data.cities ?? []))
        .catch(() => undefined);
    }, 250);
    return () => {
      controller.abort();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [cdekEnabled, value.city, value.cityText]);

  // Пункты выдачи и срок — когда выбран город.
  const cityCode = value.city?.code ?? null;
  useEffect(() => {
    if (!cdekEnabled || !cityCode) return;
    const controller = new AbortController();
    setPointsLoading(true);
    fetch(`/api/equipment/cdek/points?city=${cityCode}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((data: { points?: Point[] }) => setPoints(data.points ?? []))
      .catch(() => setPoints([]))
      .finally(() => setPointsLoading(false));
    return () => controller.abort();
  }, [cdekEnabled, cityCode]);

  useEffect(() => {
    if (!cdekEnabled || !cityCode) return;
    const controller = new AbortController();
    fetch(`/api/equipment/cdek/period?city=${cityCode}&mode=${mode}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((data: { period?: { min: number; max: number } | null }) => setPeriod(data.period ?? null))
      .catch(() => setPeriod(null));
    return () => controller.abort();
  }, [cdekEnabled, cityCode, mode]);

  function chooseCity(next: City) {
    setSuggestions([]);
    setQuery("");
    setPoints(null);
    setPeriod(null);
    set({ city: next, cityText: next.name, pointCode: "", pointLabel: "" });
  }

  function choosePoint(code: string) {
    const point = points?.find((row) => row.code === code);
    if (point) set({ pointCode: point.code, pointLabel: `${point.name}, ${point.address}` });
  }

  const filtered = useMemo(() => {
    const list = points ?? [];
    const q = query.trim().toLowerCase();
    const found = q ? list.filter((point) => `${point.address} ${point.name} ${point.code}`.toLowerCase().includes(q)) : list;
    return found.slice(0, 200);
  }, [points, query]);
  const selected = points?.find((point) => point.code === value.pointCode) ?? null;
  const usePointList = cdekEnabled && value.city !== null && (points?.length ?? 0) > 0;
  const hasCoords = (points ?? []).some((point) => point.lat !== null);

  return (
    <div className="grid gap-3">
      {pvzOnly ? null : (
        <div className="inline-flex w-fit rounded-2xl bg-[#f3f4fa] p-1" role="radiogroup" aria-label={t("delivery")}>
          {(["pvz", "door"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={value.mode === option}
              onClick={() => set({ mode: option })}
              className={cn(
                "h-9 rounded-xl px-4 text-[13.5px] font-medium transition-colors",
                value.mode === option ? "bg-white text-[#0b1024] shadow-[0_1px_3px_rgba(11,16,36,0.12)]" : "text-[#6f7282] hover:text-[#0b1024]",
              )}
            >
              {option === "pvz" ? t("modePvz") : t("modeDoor")}
            </button>
          ))}
        </div>
      )}

      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-[#6f7282]">{t("city")}</span>
        <div className="relative">
          <input
            value={value.cityText}
            onChange={(event) => {
              setPoints(null);
              setPeriod(null);
              set({ cityText: event.target.value, city: null, pointCode: "", pointLabel: "" });
            }}
            placeholder={t("cityPlaceholder")}
            autoComplete="address-level2"
            className={inputClass}
            data-testid={`${testId}-city`}
          />
          {value.city ? <Check className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-[#1f9d6b]" aria-hidden /> : null}
          {suggestions.length > 0 && !value.city ? (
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
      </label>

      {mode === "pvz" ? (
        usePointList ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[#6f7282]">
                {t("point")} · {t("pointsCount", { count: points!.length })}
              </span>
              {hasCoords ? (
                <button
                  type="button"
                  onClick={() => setShowMap((prev) => !prev)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#dcdfed] px-3 text-[12.5px] font-medium text-[#0b1024] hover:bg-[#f5f6ff]"
                >
                  <MapIcon className="size-3.5" aria-hidden />
                  {showMap ? t("hideMap") : t("showMap")}
                </button>
              ) : null}
            </div>
            {showMap ? <PvzMap points={points!} selected={value.pointCode} onSelect={choosePoint} failedText={t("mapFailed")} /> : null}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#9b9fb3]" aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("pointSearch")}
                className={cn(inputClass, "pl-10")}
                data-testid={`${testId}-point-search`}
              />
            </div>
            <ul className="max-h-56 overflow-auto rounded-2xl border border-[#ececf4] bg-white p-1" role="listbox" aria-label={t("point")} data-testid={`${testId}-point`}>
              {filtered.length === 0 ? <li className="px-3 py-2 text-[13px] text-[#6f7282]">{t("pointNotFound")}</li> : null}
              {filtered.map((point) => (
                <li key={point.code}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={value.pointCode === point.code}
                    onClick={() => choosePoint(point.code)}
                    className={cn(
                      "flex w-full flex-col rounded-xl px-3 py-2 text-left transition-colors",
                      value.pointCode === point.code ? "bg-[#eef1ff]" : "hover:bg-[#f5f6ff]",
                    )}
                  >
                    <span className="text-[13.5px] text-[#0b1024]">{point.address}</span>
                    <span className="text-[12px] text-[#6f7282]">
                      {point.name}
                      {point.workTime ? ` · ${point.workTime}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {selected ? (
              <p className="flex items-center gap-1.5 text-[12.5px] text-[#116b2a]">
                <Check className="size-3.5" aria-hidden /> {selected.address}
              </p>
            ) : null}
          </div>
        ) : pointsLoading ? (
          <p className="flex items-center gap-2 text-[13px] text-[#6f7282]">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> {t("pointsLoading")}
          </p>
        ) : (
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#6f7282]">{t("pointManual")}</span>
            <input value={value.pointText} onChange={(event) => set({ pointText: event.target.value })} className={inputClass} />
            {cdekEnabled && value.city && points?.length === 0 ? <p className="mt-1.5 text-[12px] text-[#b4541a]">{t("pointsEmpty")}</p> : null}
          </label>
        )
      ) : (
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-[#6f7282]">{t("address")}</span>
          <input value={value.address} onChange={(event) => set({ address: event.target.value })} autoComplete="street-address" className={inputClass} />
        </label>
      )}

      {period ? (
        <p className="flex items-center gap-1.5 text-[12.5px] text-[#3c4053]" data-testid={`${testId}-period`}>
          <Clock className="size-3.5 text-[#5566f6]" aria-hidden />
          {period.min === period.max ? t("periodExact", { days: period.max }) : t("periodRange", { min: String(period.min), max: String(period.max) })}
        </p>
      ) : null}
      {cdekEnabled ? null : <p className="text-[12.5px] leading-snug text-[#6f7282]">{t("manualHint")}</p>}
    </div>
  );
}
