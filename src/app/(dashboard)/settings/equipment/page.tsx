import { getTranslations } from "next-intl/server";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import type { Prisma } from "@prisma/client";
import { TemperatureChart } from "@/components/charts/temperature-chart";
import {
  AlertTriangle,
  MapPin,
  Thermometer,
  Wifi,
  WifiOff,
  Wrench,
  ThermometerSun,
} from "lucide-react";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasTemperatureSensor } from "@/lib/equipment-sensor";
import { CopyIdButton } from "@/components/settings/copy-id-button";
import { EquipmentDialog } from "@/components/settings/equipment-dialog";
import { DeleteButton } from "@/components/settings/delete-button";
import { ObjectTrashControls } from "@/components/settings/object-trash-controls";
import { PageGuide } from "@/components/ui/page-guide";
import { getUserDisplayTitle, isManagementRole } from "@/lib/user-roles";
import { canAdministerOrganizationDirectly, canManageWorkspace } from "@/lib/role-access";
import { smartLifeAccess } from "@/lib/smartlife-access";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { BuildingGroupHeader } from "@/components/settings/building-group-header";
import { EquipmentQrButtons } from "@/components/settings/equipment-qr-buttons";
import { PageActions } from "@/components/layout/page-actions";
import { PlaceFilterResults, PlaceFilterScope } from "@/components/layout/place-filter-scope";
import { loadBuildingContext, listOrganizationBuildings } from "@/lib/active-building";
import { objectsFirst, soleObjectId, viewedPointId } from "@/lib/building-scope";
import { buildPlaceOptions, groupByBuilding } from "@/lib/area-building";
import { PLACE_ALL, PLACE_NONE, resolvePlaceFilter, scopePlaces } from "@/lib/place-filter";
import { buildingInScope, isPointScoped } from "@/lib/point-scope";
import { objectInScope, objectScopeIds, objectSelectable, staffInObjectScope } from "@/lib/point-objects";
import { isUvLampEquipment, lampRemainingHours } from "@/lib/uv-lamp";
import { equipmentTemperatureHistory } from "@/lib/equipment-temperature-history";
import { EquipmentSensorRefresh, SmartLifeConnect } from "@/components/settings/smartlife-connect";
import { LampPlugCardButton } from "@/components/settings/lamp-plug-control";
import { VipSensorUpsell } from "@/components/settings/vip-sensor-upsell";
import { smartLifeBindingReading } from "@/lib/smartlife-policy";

export const dynamic = "force-dynamic";

type EquipmentTypeT = ReturnType<typeof useTranslations<"settingsManagement.points.equipmentTypes">>;

function equipmentTypeLabel(t: EquipmentTypeT, type: string): string {
  switch (type) {
    case "refrigerator":
      return t("refrigerator");
    case "freezer":
      return t("freezer");
    case "oven":
      return t("oven");
    case "dishwasher":
      return t("dishwasher");
    case "scale":
      return t("scale");
    case "thermometer":
      return t("thermometer");
    case "sensor":
      return t("sensor");
    case "uv_lamp":
      return t("uv_lamp");
    case "fryer":
      return t("fryer");
    case "other":
      return t("other");
    default:
      return type;
  }
}

type TempRangeT = ReturnType<typeof useTranslations<"settingsUi.equipmentPage">>;

function tempRange(t: TempRangeT, min: number | null, max: number | null): string {
  if (min !== null && max !== null) return `${min}°C … ${max}°C`;
  if (min !== null) return t("tempFrom", { value: min });
  if (max !== null) return t("tempTo", { value: max });
  return "—";
}

function lampLeftLabel(t: TempRangeT, lifetimeHours: number | null, usedHours: number): string {
  const remaining = lampRemainingHours(lifetimeHours, usedHours);
  return remaining === null ? "—" : t("lampLeft", { hours: Math.round(remaining) });
}

export default async function EquipmentSettingsPage({
  searchParams,
}: {
  /** `place` — фильтр по местам над списком: id точки или офиса, `none`, `all`. */
  searchParams: Promise<{ place?: string | string[] }>;
}) {
  await searchParams;
  const session = await requireAuth();
  const orgId = getActiveOrgId(session);
  const t = await getTranslations("settingsUi.equipmentPage");

  const [equipment, areas, staff, buildings, rooms, buildingContext] = await Promise.all([
    db.equipment.findMany({
      where: { area: { organizationId: orgId } },
      orderBy: { name: "asc" },
      include: {
        area: { select: { id: true, name: true, buildingId: true } },
        sensorMappings: { select: { templateId: true, readingType: true, lastReadingAt: true, lastValue: true } },
        smartLifeBinding: { select: { lastReadingAt: true, lastValue: true, connection: { select: { status: true } } } },
        smartLifeSwitch: { select: { id: true } },
      },
    }),
    db.area.findMany({
      where: { organizationId: orgId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, buildingId: true },
    }),
    db.user.findMany({
      where: { organizationId: orgId, ...ORG_ROSTER_WHERE },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, positionTitle: true, canManageSettings: true, buildingIds: true, jobPosition: { select: { name: true } } },
    }),
    listOrganizationBuildings(orgId),
    db.room.findMany({
      where: { building: { organizationId: orgId } },
      select: { id: true, name: true, buildingId: true },
    }),
    loadBuildingContext(session),
  ]);
  // Точка → помещение → оборудование (2026-10-17). Фильтр по местам над
  // списком — как у сотрудников (2026-10-28), это единственный выбор точки на
  // странице (переключатель в шапке скрыт, 2026-10-29); без выбора в адресе —
  // «Все». У точки — её оборудование и оборудование цехов без точки (оно
  // видно на каждой точке), «Без точки» — только оно. Места — только точки
  // человека: руководитель точки чужих не видит; офис — если у него есть объекты.
  const showPlaceFilter = buildingContext.enabled;
  const scopeIds = showPlaceFilter
    ? new Set(buildingContext.buildings.filter((building) => buildingInScope(session.user, building.id)).map((building) => building.id))
    : null;
  const scope = scopePlaces({
    items: equipment,
    buildingIdOf: (item) => item.area.buildingId,
    buildings,
    scopeIds,
  });
  const place = resolvePlaceFilter({
    // Точку выбирают только в шапке (владелец, 2026-11-18): своих чипов мест
    // у списка больше нет, `?place=` из старых ссылок не действует.
    requested: null,
    places: scope.buildings.map((building) => building.id),
    hasNone: scope.loose.length > 0,
    // Без выбора в адресе — точка из шапки (2026-11-11): фильтр с ней согласован.
    headerPointId: showPlaceFilter ? viewedPointId(buildingContext) : null,
  });
  const placePointId = place && place !== PLACE_NONE ? place : null;
  const groups = groupByBuilding(scope.items, (item) => item.area.buildingId, scope.buildings, {
    activeBuildingId: placePointId,
    keepEmpty: true,
  }).filter((group) => place !== PLACE_NONE || group.building === null);
  // Окно оборудования — только места точек человека (аудит точек, 2026-11-01):
  // руководитель точки не видит и не выбирает цеха, помещения и людей чужих точек.
  const orgBuildingIds = buildings.map((building) => building.id);
  const dialogScopeIds = objectScopeIds({
    enabled: showPlaceFilter,
    personBuildingIds: buildingContext.buildings.map((building) => building.id),
    actor: session.user,
  });
  // Объекты первыми: «по умолчанию первое здание» в окне оборудования — объект, не офис.
  const dialogBuildings = objectsFirst(buildings).filter((building) => objectInScope(dialogScopeIds, orgBuildingIds, building.id));
  const dialogAreas = areas.filter((area) => objectSelectable(session.user, dialogScopeIds, orgBuildingIds, area.buildingId));
  const dialogRooms = rooms.filter((room) => objectSelectable(session.user, dialogScopeIds, orgBuildingIds, room.buildingId));
  const buildingOptions = dialogBuildings.map((building) => ({ id: building.id, name: building.name }));
  // Сколько оборудования на экране — для кнопок QR: они печатают то же, что в списке.
  const visibleCount = buildings.length === 0 ? equipment.length : groups.reduce((sum, group) => sum + group.items.length, 0);
  const qrPoint = showPlaceFilter ? (place === PLACE_NONE ? PLACE_NONE : (placePointId ?? PLACE_ALL)) : null;
  const places = buildPlaceOptions({ buildings: dialogBuildings, areas: dialogAreas, rooms: dialogRooms });
  // Новое оборудование — в отмеченную точку, а если точка одна — в неё.
  // Единственный объект — по умолчанию он (офис не в счёт, 2026-11-24).
  const defaultBuildingId = placePointId ?? soleObjectId(buildings);
  // «Кто заполняет» по QR: руководство заполняет любой объект — в выборе не нужно.
  const fillerOptions = staff
    .filter((user) => staffInObjectScope(dialogScopeIds, orgBuildingIds, user.buildingIds))
    .map((user) => ({
    id: user.id,
    name: user.name,
    position: getUserDisplayTitle(user) || null,
    management: isManagementRole(user.role) || user.canManageSettings,
    // Объекты человека: окно показывает в «Кто заполняет» людей выбранного объекта.
    buildingIds: user.buildingIds,
  }));

  // «Кто заполняет по QR» фильтруется по объекту по тому же правилу, что и
  // QR-страница (`loadQrPointScope`): точки включены и их хотя бы две.
  const fillerScopeBuildingIds = showPlaceFilter && buildings.length >= 2 ? orgBuildingIds : [];

  // IoT readings — только оборудование на экране своих точек.
  const iotIds = scope.items.filter((e) => hasTemperatureSensor(e)).map((e) => e.id);
  const readings: Record<string, { temp: number; time: Date; online?: boolean }> = {};
  for (const eqId of iotIds) {
    const item = scope.items.find((equipment) => equipment.id === eqId)!;
    if (item.smartLifeBinding) {
      const latest = smartLifeBindingReading(item.smartLifeBinding);
      if (latest) readings[eqId] = latest;
      continue;
    }
    const entry = await db.journalEntry.findFirst({
      where: {
        equipmentId: eqId,
        organizationId: orgId,
        data: { path: ["source"], string_contains: "tuya" },
      },
      orderBy: { createdAt: "desc" },
      select: { data: true, createdAt: true },
    });
    const latest = equipmentTemperatureHistory(entry ? [entry] : [], item.sensorMappings, new Date(0)).at(-1);
    if (latest) readings[eqId] = { temp: latest.temperature, time: new Date(latest.time) };
  }

  // Дубли названий — в пределах объекта и общего оборудования: у объектов
  // свои журналы и QR-плакаты (2026-12-09, src/lib/equipment-name-scope.ts).
  const existingEquipment = scope.items.map((item) => ({
    id: item.id,
    name: item.name,
    buildingId: showPlaceFilter ? item.area.buildingId : null,
  }));
  // Этап 3 (AC17): кнопки — только тем, кто ведёт кабинет. Наблюдатель,
  // контроль-группа и партнёр на просмотр видят список без кнопок: их
  // изменения прокси всё равно отклонит. Согласовано с DELETE
  // /api/equipment/[id] (полный доступ, а «только смотрит» режет прокси).
  const canManage = canManageWorkspace(session.user);
  const canDelete = canManage;
  // Smart Life: привязать датчики — шеф тоже, подключить аккаунт — «Администратор».
  const smartLife = smartLifeAccess(session.user);

  // Оборудование без точки — общее, его ведёт офис: руководителю точки — только просмотр.
  const sharedReadOnly = isPointScoped(session.user);

  const dialogProps: EquipmentDialogShared = {
    areas: dialogAreas,
    buildings: buildingOptions,
    places,
    existingEquipment,
    fillerOptions,
    orgBuildingIds: fillerScopeBuildingIds,
    plugControl: !isPointScoped(session.user),
  };

  // Датчики температуры (раньше — на главной, меню 2026-10-16) — своих точек.
  const iotEquipment = scope.items
    .filter((item) => hasTemperatureSensor(item))
    .map((item) => ({ id: item.id, name: item.name, tuyaDeviceId: item.tuyaDeviceId }));

  return (
    <div className="space-y-5">
      <EquipmentSensorRefresh enabled={scope.items.some((item) => !!item.smartLifeBinding)} />
      {iotEquipment.length > 0 ? (
        <section className="overflow-hidden rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
              <ThermometerSun className="size-5" />
            </span>
            <h2 className="text-[18px] font-semibold text-[#0b1024]">{t("sensorsTitle")}</h2>
          </div>
          <TemperatureChart equipmentList={iotEquipment} />
        </section>
      ) : null}
      <PageGuide
        title={t("guideTitle")}
        storageKey="settings-equipment-v2"
        bullets={[
          { title: t("guide1Title"), body: t("guide1Body") },
          { title: t("guide2Title"), body: t("guide2Body") },
          { title: t("guide3Title"), body: t("guide3Body") },
          { title: t("guide4Title"), body: t("guide4Body") },
          { title: t("guide5Title"), body: t("guide5Body") },
          { title: t("guide6Title"), body: t("guide6Body") },
        ]}
        qa={[
          { q: t("qa1Q"), a: t("qa1A") },
          { q: t("qa2Q"), a: t("qa2A") },
        ]}
      />
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>

          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-[#f0edff] text-[#7a5cff]">
              <Wrench className="size-5" />
            </div>
            <div>
              <h1 className="text-[clamp(1.75rem,2vw+1rem,2rem)] leading-tight font-bold tracking-[-0.02em] text-[#0b1024]">
                {t("title")}
              </h1>
              <p className="mt-0.5 text-[14px] text-[#6f7282]">
                {buildings.length > 1
                  ? t("subtitleByPoints")
                  : t("subtitle")}
              </p>
            </div>
          </div>
        </div>
        {/* QR и «Добавить» — одной строкой на телефоне; уехали вверх при
            прокрутке — закрепляются снизу (`PageActions`, владелец 2026-11-23). */}
        {canManage ? (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
          {smartLife.manage ? <SmartLifeConnect key={orgId} canConnect={smartLife.connect} equipment={scope.items
            .filter((item) => ["fridge", "refrigerator", "freezer"].includes(item.type))
            .map((item) => ({ id: item.id, name: item.name, area: item.area.name }))} /> : null}
        <PageActions dock>
          {/* QR — оборудование из списка (скан 98: раньше печаталось всё оборудование организации). */}
          {visibleCount > 0 ? <EquipmentQrButtons point={qrPoint} /> : null}
          {/* Корзина: удалённое 30 дней можно вернуть; «Убрать несколько» — отметить и убрать разом. */}
          {canDelete ? (
            <ObjectTrashControls
              kind="equipment"
              objects={scope.items.map((item) => ({ id: item.id, name: item.name, hint: item.area.name }))}
            />
          ) : null}
          <EquipmentDialog
            triggerLabel={t("addShort")}
            // Новая точка по умолчанию после смены фильтра (окно помнит выбор до закрытия).
            key={defaultBuildingId ?? "none"}
            areas={dialogAreas}
            buildings={buildingOptions}
            places={places}
            defaultBuildingId={defaultBuildingId}
            existingEquipment={existingEquipment}
            fillerOptions={fillerOptions}
            orgBuildingIds={fillerScopeBuildingIds}
            plugControl={!isPointScoped(session.user)}
          />
        </PageActions>
        </div>
        ) : null}
      </div>

      {/* Холодильники без датчика: на ВИП — докупка, без ВИП — ссылка на тарифы (2026-12-18).
          Покупка и тариф — «Администратор» без партнёра (этап 3, как /api/equipment/vip-order). */}
      {canAdministerOrganizationDirectly(session.user) && !isPointScoped(session.user) ? <VipSensorUpsell organizationId={orgId} /> : null}

      {/* Чипы мест и список — одна область: нажатие на чип показывает
          скелет списка, пока не придут данные места (2026-10-29). */}
      <PlaceFilterScope>

      {/* Content */}
      <PlaceFilterResults>
      {scope.items.length === 0 ? (
        <div className="rounded-2xl border border-[#ececf4] bg-white px-8 py-16 text-center shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#f0edff]">
            <Wrench className="size-7 text-[#7a5cff]" />
          </div>
          <h3 className="mt-5 text-[17px] font-semibold text-[#0b1024]">
            {t("emptyTitle")}
          </h3>
          <p className="mt-2 text-[14px] text-[#6f7282]">
            {canManage
              ? t("emptyAdd")
              : t("emptyNone")}
          </p>
        </div>
      ) : (
        buildings.length === 0 ? (
          <EquipmentTable
            items={equipment}
            readings={readings}
            canManage={canManage}
            canDelete={canDelete}
            sharedReadOnly={sharedReadOnly}
            dialog={dialogProps}
          />
        ) : (
          <div className="space-y-6">
            {groups.map((group) => (
              <section key={group.building?.id ?? "loose"} className="space-y-3" data-testid="equipment-building-group">
                <BuildingGroupHeader
                  building={group.building}
                  countLabel={t("unitCount", { count: group.items.length })}
                  looseHint={t("looseHint")}
                />
                {group.items.length > 0 ? (
                  <EquipmentTable
                    items={group.items}
                    readings={readings}
                    canManage={canManage}
                    canDelete={canDelete}
                    sharedReadOnly={sharedReadOnly}
                    dialog={dialogProps}
                  />
                ) : (
                  <div className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-5 py-6 text-[13px] text-[#6f7282]">
                    {t("emptyPoint")}
                  </div>
                )}
              </section>
            ))}
          </div>
        )
      )}
      </PlaceFilterResults>
      </PlaceFilterScope>
    </div>
  );
}

type EquipmentDialogShared = Pick<
  ComponentProps<typeof EquipmentDialog>,
  "areas" | "buildings" | "places" | "existingEquipment" | "fillerOptions" | "orgBuildingIds" | "plugControl"
>;

type EquipmentRow = Prisma.EquipmentGetPayload<{
  include: { area: { select: { id: true; name: true; buildingId: true } } };
}> & { sensorMappings?: { readingType: string }[]; smartLifeBinding?: Parameters<typeof smartLifeBindingReading>[0] | null; smartLifeSwitch?: { id: string } | null };

function EquipmentTable({
  items,
  readings,
  canManage,
  canDelete,
  sharedReadOnly = false,
  dialog,
}: {
  items: EquipmentRow[];
  readings: Record<string, { temp: number; time: Date; online?: boolean }>;
  canManage: boolean;
  canDelete: boolean;
  /** Общее оборудование (без точки) — без кнопок правки (руководитель точки). */
  sharedReadOnly?: boolean;
  dialog: EquipmentDialogShared;
}) {
  const t = useTranslations("settingsUi.equipmentPage");
  const tTypes = useTranslations("settingsManagement.points.equipmentTypes");
  const tSensor = useTranslations("smartLife.statuses");
  const tLife = useTranslations("smartLife");
  return (
    <div className="overflow-x-auto rounded-2xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
      <div className="space-y-3 sm:hidden" data-equipment-mobile>
        {items.map((item) => {
          const reading = readings[item.id];
          const age = reading ? (Date.now() - reading.time.getTime()) / 60000 : null;
          const online = reading?.online ?? (age !== null && age >= -5 && age <= 120);
          const sensor = hasTemperatureSensor(item);
          const outOfRange = reading && ((item.tempMin != null && reading.temp < item.tempMin) || (item.tempMax != null && reading.temp > item.tempMax));
          return <article key={item.id} className="rounded-2xl bg-[var(--app-veil)] p-4">
            <p className="break-words text-[16px] font-semibold">{item.name}</p>
            <p className="mt-1 text-[13px] text-[#6f7282]">{item.area.name} · {isUvLampEquipment(item)
              ? lampLeftLabel(t, item.lampLifetimeHours, item.lampUsedHours) : tempRange(t, item.tempMin, item.tempMax)}</p>
            {item.smartLifeSwitch ? <LampPlugCardButton equipmentId={item.id} /> : null}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                {sensor ? <>
                  <p className={online ? "text-[13px] text-[#136b2a]" : "text-[13px] text-[#d2453d]"}>{online ? tSensor("connected") : item.smartLifeBinding?.connection.status === "connected" ? tLife("noReading") : tSensor("unavailable")}</p>
                  {reading ? <p className={outOfRange ? "font-semibold tabular-nums text-[#d2453d]" : "font-semibold tabular-nums"}>{reading.temp} °C</p> : null}
                </> : null}
              </div>
              {canManage && !(sharedReadOnly && !item.area.buildingId) ? <EquipmentActions item={item} dialog={dialog} canDelete={canDelete} /> : null}
            </div>
          </article>;
        })}
      </div>
      <table className="hidden w-full min-w-[720px] text-[15px] sm:table">
        <thead className="bg-[#f8f9fc] text-[13px] text-[#6f7282]">
          <tr>
            {/* Закреплена: на телефоне таблицу крутят вбок, и без
                названия остаются безымянные строки. */}
            <th className="sticky left-0 z-10 bg-[#f8f9fc] px-6 py-3 text-left font-medium">
              {t("colName")}
            </th>
            <th className="px-6 py-3 text-left font-medium">{t("colType")}</th>
            <th className="px-6 py-3 text-left font-medium">{t("colRoom")}</th>
            <th className="px-6 py-3 text-left font-medium">{t("colRange")}</th>
            <th className="px-6 py-3 text-center font-medium">{tTypes("sensor")}</th>
            {canManage && (
              <th className="w-[100px] px-6 py-3 text-right font-medium">
                {t("colActions")}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const reading = readings[item.id];
            const minutesAgo = reading
              ? Math.round(
                  (Date.now() - reading.time.getTime()) / 60000
                )
              : null;
            const online =
              reading?.online ?? (minutesAgo !== null && minutesAgo <= 120 && minutesAgo >= -5);
            const outOfRange =
              reading &&
              ((item.tempMin != null && reading.temp < item.tempMin) ||
                (item.tempMax != null && reading.temp > item.tempMax));

            return (
              <tr
                key={item.id}
                className="border-t border-[#f0f1f8] transition-colors hover:bg-[#fafbff]"
              >
                <td className="sticky left-0 z-10 bg-white px-6 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-[#f5f3ff] text-[#7a5cff]">
                      <Thermometer className="size-4" />
                    </div>
                    <div>
                      <div className="font-medium text-[#0b1024]">
                        {item.name}
                      </div>
                      {item.serialNumber && (
                        <div className="text-[12px] text-[#9b9fb3]">
                          S/N {item.serialNumber}
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4 text-[#6f7282]">
                  {equipmentTypeLabel(tTypes, item.type)}
                </td>
                <td className="px-6 py-4">
                  <span className="inline-flex items-center gap-1.5 text-[14px] text-[#6f7282]">
                    <MapPin className="size-3" />
                    {item.area.name}
                  </span>
                </td>
                <td className="px-6 py-4 font-mono text-[14px] text-[#0b1024]">
                  {/* У УФ-лампы температуры нет — показываем остаток ресурса. */}
                  {isUvLampEquipment(item)
                    ? lampLeftLabel(t, item.lampLifetimeHours, item.lampUsedHours)
                    : tempRange(t, item.tempMin, item.tempMax)}
                  {item.smartLifeSwitch ? <LampPlugCardButton equipmentId={item.id} /> : null}
                </td>
                <td className="px-6 py-4 text-center">
                  {hasTemperatureSensor(item) ? (
                    <div className="inline-flex flex-col items-center gap-1">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          online
                            ? "bg-[#ecfdf5] text-[#136b2a]"
                            : "bg-[#fff4f2] text-[#d2453d]"
                        }`}
                      >
                        {online ? (
                          <Wifi className="size-3" />
                        ) : (
                          <WifiOff className="size-3" />
                        )}
                        {online ? tSensor("connected") : item.smartLifeBinding?.connection.status === "connected" ? tLife("noReading") : tSensor("unavailable")}
                      </span>
                      {reading && (
                        <span
                          className={`inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums ${
                            outOfRange
                              ? "text-[#d2453d]"
                              : "text-[#136b2a]"
                          }`}
                        >
                          {outOfRange && (
                            <AlertTriangle className="size-3" />
                          )}
                          {reading.temp}°C
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-[13px] text-[#c7ccea]">—</span>
                  )}
                </td>
                {canManage && (
                  <td className="px-6 py-4">
                    {sharedReadOnly && !item.area.buildingId ? null : (
                    <EquipmentActions item={item} dialog={dialog} canDelete={canDelete} />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EquipmentActions({ item, dialog, canDelete }: { item: EquipmentRow; dialog: EquipmentDialogShared; canDelete: boolean }) {
  const t = useTranslations("settingsUi.equipmentPage");
  return (
    <div className="flex justify-end gap-1">
      <CopyIdButton id={item.id} hint={t("copyIdHint")} />
      <EquipmentDialog {...dialog} equipmentBuildingId={item.area.buildingId} equipment={{
        id: item.id, name: item.name, type: item.type, areaId: item.area.id,
        serialNumber: item.serialNumber, tempMin: item.tempMin, tempMax: item.tempMax,
        tuyaDeviceId: item.tuyaDeviceId ?? null, fillerUserIds: item.fillerUserIds,
        sensorConnected: hasTemperatureSensor(item),
        lampModel: item.lampModel, lampLifetimeHours: item.lampLifetimeHours,
        lampInstalledAt: item.lampInstalledAt ? item.lampInstalledAt.toISOString().slice(0, 10) : null,
        lampUsedHours: item.lampUsedHours,
      }} />
      {canDelete ? <DeleteButton id={item.id} endpoint="/api/equipment"
        entityName={t("entityName", { name: item.name })} usageEndpoint={`/api/equipment/${item.id}/usage`} toTrash /> : null}
    </div>
  );
}
