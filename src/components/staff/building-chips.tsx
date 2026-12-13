"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftRight, Building2, Check, MapPin, Star } from "lucide-react";
import type { BuildingOption } from "@/lib/building-scope";
import {
  staffOffice,
  staffPrimaryAfterSelection,
  staffWorkplaceOptions,
  toggleManagedObject,
  toggleStaffOffice,
  toggleStaffWorkplace,
} from "@/lib/staff-workplace-options";
import { cn } from "@/lib/utils";

/**
 * Точки (2026-09-05): чипы «на каких точках работает сотрудник».
 *
 * Ничего не выбрано — работает на всех точках (так и подписано), поэтому
 * у существующих сотрудников после включения точек ничего не ломается.
 * Стиль — как у WeekdayChips, чтобы блок «Выходные» и блок «Точки» в
 * одном диалоге читались одинаково. Больше трёх точек — сворачиваем,
 * чтобы диалог на телефоне оставался в одном экране.
 *
 * Основная точка (2026-10-27): у человека на ≥ 2 точках рядом с каждой
 * выбранной — звезда; основная точка — та, по которой приходят уведомления
 * «по месту». Временная точка (замена) помечена значком ⇄.
 *
 * Офис (2026-12-13, владелец: «пункт офис отдельный визуально — там все
 * руководители объектов»): передан `onManagedChange` — над объектами отдельная
 * плашка «Офис». Включена — сотрудник работает в офисе, а чипы ниже — объекты,
 * которыми он руководит (`managedValue`, пусто — всеми).
 */
const VISIBLE_LIMIT = 3;

export function BuildingChips(props: {
  buildings: BuildingOption[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** Основная точка; передан `onPrimaryChange` — звезда у выбранных точек. */
  primaryId?: string | null;
  onPrimaryChange?: (id: string | null) => void;
  /** Временная точка (замена) — значок на чипе. */
  temporaryId?: string | null;
  /** Объекты руководства сотрудника офиса; с `onManagedChange` — плашка «Офис». */
  managedValue?: string[];
  onManagedChange?: (next: string[]) => void;
}) {
  const { buildings, value, onChange, disabled, onPrimaryChange, onManagedChange } = props;
  const t = useTranslations("staffManagement.buildings");
  const [expanded, setExpanded] = useState(false);
  const options = staffWorkplaceOptions(buildings, value);
  const { objects } = options;
  if (objects.length === 0) return null;
  const office = onManagedChange ? staffOffice(buildings) : null;
  const inOffice = office !== null && value.includes(office.id);
  const managed = (props.managedValue ?? []).filter((id) => objects.some((building) => building.id === id));
  // В офисе чипы — объекты руководства, иначе — где работает.
  const chosenIds = inOffice ? managed : options.selectedIds;
  const all = inOffice ? managed.length === 0 : options.all;
  const select = (next: string[]) => {
    onChange(next);
    const primary = staffPrimaryAfterSelection(buildings, next, props.primaryId ?? null);
    if (primary !== (props.primaryId ?? null)) onPrimaryChange?.(primary);
  };
  const toggleOffice = () => {
    const next = toggleStaffOffice(buildings, { buildingIds: value, managedBuildingIds: managed });
    select(next.buildingIds);
    onManagedChange?.(next.managedBuildingIds);
  };
  const pickAll = () => (inOffice ? onManagedChange?.([]) : select([]));
  const pickObject = (id: string) =>
    inOffice
      ? onManagedChange?.(toggleManagedObject(buildings, managed, id))
      : select(toggleStaffWorkplace(buildings, value, id));
  const collapsible = objects.length > VISIBLE_LIMIT;
  const visible = !collapsible || expanded ? objects : objects.filter(
    (building, index) => index < VISIBLE_LIMIT || chosenIds.includes(building.id),
  );
  const hidden = objects.length - visible.length;
  const selectedPoints = objects.filter((building) => chosenIds.includes(building.id));
  const showPrimary = !inOffice && Boolean(onPrimaryChange) && selectedPoints.length >= 2;
  const primaryId = showPrimary && props.primaryId && value.includes(props.primaryId) ? props.primaryId : null;
  const headerHint = inOffice
    ? t("officeHeaderHint")
    : options.administrative && !office
      ? t("administrativeHint")
      : options.unavailable
        ? t("unavailableHint")
        : showPrimary
          ? t("primaryHint")
          : t("allTasksHint");

  const chipClass = (active: boolean) =>
    cn(
      "inline-flex h-9 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
      active
        ? "border-[#5566f6] bg-[#5566f6] text-white hover:bg-[#4a5bf0]"
        : "border-[#dcdfed] bg-white text-[#6f7282] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] hover:text-[#0b1024]",
    );

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#9b9fb3]">
          {t("heading")}
        </div>
        <span className="max-w-[65%] text-right text-[11px] leading-snug text-[#6f7282]">
          {headerHint}
        </span>
      </div>
      {office ? (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={inOffice}
          title={inOffice ? t("officeOnTitle") : t("officeOffTitle")}
          onClick={toggleOffice}
          data-office-tile=""
          className={cn(
            "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
            inOffice
              ? "bg-[#5566f6] text-white hover:bg-[#4a5bf0]"
              : "bg-[var(--app-veil)] text-[#0b1024] hover:bg-[var(--app-veil-hover)]",
          )}
        >
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg",
              inOffice ? "bg-white/15 text-white" : "bg-white text-[#5566f6]",
            )}
          >
            <Building2 className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold leading-tight">{t("office")}</span>
            <span className={cn("block text-[12px] leading-snug", inOffice ? "text-white/80" : "text-[#6f7282]")}>
              {t("officeSub")}
            </span>
          </span>
          {inOffice ? <Check className="size-4 shrink-0" aria-hidden /> : null}
        </button>
      ) : null}
      {office ? (
        <div
          className="pt-1 text-[11px] font-medium uppercase tracking-[0.14em] text-[#9b9fb3]"
          data-building-chips-section={inOffice ? "managed" : "objects"}
        >
          {inOffice ? t("managedHeading") : t("objectsHeading")}
        </div>
      ) : null}
      <div
        role="group"
        aria-label={inOffice ? t("managedLabel") : (props.ariaLabel ?? t("employeeLabel"))}
        className="flex flex-wrap gap-1"
      >
        <button
          type="button"
          disabled={disabled}
          aria-pressed={all}
          title={inOffice ? t("managedAllTitle") : t("allTitle")}
          onClick={pickAll}
          className={chipClass(all)}
        >
          {t("all")}
        </button>
        {visible.map((building) => {
          const active = chosenIds.includes(building.id);
          const temporary = !inOffice && active && props.temporaryId === building.id;
          const chip = (
            <button
              key={building.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              title={
                temporary
                  ? t("temporaryTitle", { name: building.name })
                  : building.address
                    ? `${building.name}, ${building.address}`
                    : building.name
              }
              onClick={() => pickObject(building.id)}
              className={cn(chipClass(active), showPrimary && active && "rounded-r-none border-r-0")}
              data-building-chip={building.id}
            >
              {temporary ? <ArrowLeftRight className="size-3.5 shrink-0" /> : <MapPin className="size-3.5 shrink-0" />}
              <span className="truncate">{building.name}</span>
            </button>
          );
          if (!showPrimary || !active) return chip;
          const isPrimary = primaryId === building.id;
          return (
            <span key={building.id} className="inline-flex max-w-full">
              {chip}
              <button
                type="button"
                disabled={disabled}
                aria-pressed={isPrimary}
                aria-label={isPrimary ? t("primaryOn", { name: building.name }) : t("makePrimary", { name: building.name })}
                title={isPrimary ? t("primaryOn", { name: building.name }) : t("makePrimary", { name: building.name })}
                onClick={() => onPrimaryChange?.(isPrimary ? null : building.id)}
                data-primary-star={building.id}
                className="inline-flex h-9 items-center rounded-r-lg border border-l-white/30 border-[#5566f6] bg-[#5566f6] px-2 text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              >
                <Star className={cn("size-3.5", isPrimary ? "fill-current" : "opacity-60")} />
              </button>
            </span>
          );
        })}
        {collapsible && (expanded || hidden > 0) ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex h-9 items-center rounded-lg px-2.5 text-[13px] font-medium text-[#5566f6] transition-colors hover:bg-[#f5f6ff]"
          >
            {expanded ? t("collapse") : t("more", { count: hidden })}
          </button>
        ) : null}
      </div>
      {/* Без точки сотрудник попадает в журналы и QR каждой точки (2026-10-29). */}
      {inOffice ? (
        <p className="text-[12px] leading-snug text-[#6f7282]" data-building-chips-managed={all ? "all" : "some"}>
          {all ? t("managedAllHint") : t("managedSomeHint")}
        </p>
      ) : all ? (
        <p className="text-[12px] leading-snug text-[#6f7282]" data-building-chips-everywhere="">
          {t("allEverywhereHint")}
        </p>
      ) : null}
    </div>
  );
}
