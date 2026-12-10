import Link from "next/link";
import { Building2, MapPin, QrCode, Wrench } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { useTranslations } from "next-intl";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { AreaDialog } from "@/components/settings/area-dialog";
import { AreaCreateButton, AreaRoomEditButton, AreaRoomEditorProvider } from "@/components/settings/area-room-editor";
import type { BuildingRoom } from "@/app/(dashboard)/settings/buildings/buildings-client";
import { ROOM_EDITOR_SELECT } from "@/lib/room-editor-select";
import { DeleteButton } from "@/components/settings/delete-button";
import { isManagementRole } from "@/lib/user-roles";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { PageGuide } from "@/components/ui/page-guide";
import { PlaceFilterResults, PlaceFilterScope } from "@/components/layout/place-filter-scope";
import { BuildingGroupHeader } from "@/components/settings/building-group-header";
import { QrActions } from "@/components/layout/qr-actions";
import { loadClimateQrRooms } from "@/lib/qr-fill-poster";
import { PageActions } from "@/components/layout/page-actions";
import { loadBuildingContext, listOrganizationBuildings } from "@/lib/active-building";
import { objectsFirst, soleObjectId, viewedPointId } from "@/lib/building-scope";
import { areaUserDescription, groupByBuilding, pickMirrorRoom } from "@/lib/area-building";
import { PLACE_ALL, PLACE_NONE, resolvePlaceFilter, scopePlaces } from "@/lib/place-filter";
import { buildingInScope, isPointScoped, staffScopeWhere } from "@/lib/point-scope";
import { objectInScope, objectScopeIds } from "@/lib/point-objects";
import { SectionJump } from "@/components/shared/section-jump";

export const dynamic = "force-dynamic";

export default async function AreasSettingsPage({
  searchParams,
}: {
  /** `place` — фильтр по местам над списком: id точки или офиса, `none`, `all`. */
  searchParams: Promise<{ place?: string | string[] }>;
}) {
  await searchParams;
  const session = await requireAuth();
  const orgId = getActiveOrgId(session);
  const t = await getTranslations("settingsUi.areasPage");
  const tRooms = await getTranslations("settingsUi.buildingsPage");

  const [areas, buildings, buildingContext, qrRooms, rooms, roomUsers] = await Promise.all([
    db.area.findMany({
      where: { organizationId: orgId },
      orderBy: { name: "asc" },
      include: {
        _count: { select: { equipment: true } },
        // id оборудования — для QR-наклеек цеха в строке (2026-12-10).
        equipment: { select: { id: true }, orderBy: { name: "asc" } },
      },
    }),
    listOrganizationBuildings(orgId),
    loadBuildingContext(session),
    // Плакаты помещений — только с включённым климатом (`climateQrRoomIds`).
    loadClimateQrRooms(orgId),
    // Помещения объектов — у цеха с помещением карандаш открывает полное окно
    // помещения, как «Настроить» на странице объекта (2026-12-09).
    db.room.findMany({
      where: { building: { organizationId: orgId } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: ROOM_EDITOR_SELECT,
    }),
    // «Кто убирает / Кто проверяет» в окне помещения — как на странице объекта.
    db.user.findMany({
      where: { organizationId: orgId, isActive: true, archivedAt: null, ...staffScopeWhere(session.user) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, isRoot: true, positionTitle: true, jobPosition: { select: { name: true } } },
    }),
  ]);
  // Точка → её цеха (2026-10-17); точек нет — плоский список, как раньше.
  // Точка — из шапки, своего выбора у списка нет (2026-11-18). У точки — её
  // цеха и цеха без точки (они видны на каждой точке); «Вся организация» —
  // все. Места — только точки человека: руководитель точки чужих не видит.
  const showPlaceFilter = buildingContext.enabled;
  const scope = scopePlaces({
    items: areas,
    buildingIdOf: (area) => area.buildingId,
    buildings,
    scopeIds: showPlaceFilter
      ? new Set(buildingContext.buildings.filter((building) => buildingInScope(session.user, building.id)).map((building) => building.id))
      : null,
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
  const groups = groupByBuilding(scope.items, (area) => area.buildingId, scope.buildings, {
    activeBuildingId: placePointId,
    keepEmpty: true,
  }).filter((group) => place !== PLACE_NONE || group.building === null);
  // Точки в окне цеха — только точки человека (аудит точек, 2026-11-01).
  const orgBuildingIds = buildings.map((building) => building.id);
  const dialogScopeIds = objectScopeIds({
    enabled: showPlaceFilter,
    personBuildingIds: buildingContext.buildings.map((building) => building.id),
    actor: session.user,
  });
  // Объекты первыми: «по умолчанию первое здание» в окне цеха — объект, не офис.
  const buildingOptions = objectsFirst(buildings)
    .filter((building) => objectInScope(dialogScopeIds, orgBuildingIds, building.id))
    .map((building) => ({ id: building.id, name: building.name }));
  // Цех без точки — общий, его ведёт офис: руководителю точки — только просмотр.
  const pointScoped = isPointScoped(session.user);
  // QR «Помещений» — плакаты помещений объектов на экране, как «Плакаты
  // помещений» на странице объекта (владелец, 2026-12-09: раньше здесь были
  // наклейки оборудования). Цеха без объекта помещений не имеют.
  const visibleBuildingIds = new Set(groups.flatMap((group) => (group.building ? [group.building.id] : [])));
  const qrRoomCount = place === PLACE_NONE ? 0 : qrRooms.filter((room) => visibleBuildingIds.has(room.buildingId)).length;
  const qrPoint = showPlaceFilter ? (placePointId ?? PLACE_ALL) : null;
  const qrHref = `/settings/qr-posters?kind=rooms${qrPoint ? `&point=${encodeURIComponent(qrPoint)}` : ""}`;
  // Новый цех — в отмеченную точку, а если объект один — в него (офис не в счёт, 2026-11-24).
  const defaultBuildingId = placePointId ?? soleObjectId(buildings);

  const canManage = isManagementRole(session.user.role);
  // Раньше: isManagerRole — только role=manager. head_chef видел список,
  // но кнопка «Удалить» была скрыта, хотя API уже разрешает делете
  // (после фикса /api/areas/[id] DELETE на hasFullWorkspaceAccess).
  // Согласовываем UI с API, плюс ROOT-impersonation также проходит.
  const canDelete = hasFullWorkspaceAccess({
    role: session.user.role,
    isRoot: session.user.isRoot === true,
  });

  // Помещение цеха (обратное зеркало «помещение ↔ цех по названию»).
  const roomOf = (area: { name: string; buildingId: string | null }) => pickMirrorRoom(rooms, area);

  return (
    <AreaRoomEditorProvider users={roomUsers} rooms={rooms}>
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>

          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
              <Building2 className="size-5" />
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
        {canManage ? (
          // QR и «Добавить цех» — одной строкой на телефоне; уехали вверх при
          // прокрутке — закрепляются снизу (`PageActions`, владелец 2026-11-23).
          <PageActions dock>
            {qrRoomCount > 0 ? (
              <QrActions
                items={[{ key: "rooms", href: qrHref, label: tRooms("qrPosters"), hint: tRooms("qrPostersHint") }]}
                phoneLabel={tRooms("qrPostersShort")}
              />
            ) : null}
            {/* key — новая точка по умолчанию после смены фильтра (окно помнит выбор до закрытия). */}
            <AreaCreateButton
              key={defaultBuildingId ?? "none"}
              buildings={buildingOptions}
              defaultBuildingId={defaultBuildingId}
              allowNoPoint={!pointScoped}
            />
          </PageActions>
        ) : null}
      </div>

      <PageGuide
        storageKey="settings-areas"
        title={t("guideTitle")}
        bullets={[
          {
            title: t("guide1Title"),
            body: t("guide1Body"),
          },
          {
            title: t("guide2Title"),
            body: t("guide2Body"),
          },
          // «Группировка оборудования» убрана — зачёркнута владельцем (2026-11-23).
          {
            title: t("guide4Title"),
            body: t("guide4Body"),
          },
        ]}
      />

      <PlaceFilterScope>

        {/* Content */}
        <PlaceFilterResults>
          {areas.length === 0 && buildings.length === 0 ? (
            <EmptyState canManage={canManage} />
          ) : buildings.length === 0 ? (
            <AreasTable
              areas={areas}
              canManage={canManage}
              canDelete={canDelete}
              buildings={buildingOptions}
              pointScoped={pointScoped}
              roomOf={roomOf}
            />
          ) : (
            <div className="space-y-6">
              {groups.map((group) => (
                <section key={group.building?.id ?? "loose"} className="space-y-3" data-testid="area-building-group">
                  <BuildingGroupHeader
                    building={group.building}
                    countLabel={t("workshopCount", { count: group.items.length })}
                    looseHint={t("looseHint")}
                  />
                  {group.items.length > 0 ? (
                    <AreasTable
                      areas={group.items}
                      canManage={canManage}
                      canDelete={canDelete}
                      buildings={buildingOptions}
                      pointScoped={pointScoped}
                      roomOf={roomOf}
                    />
                  ) : (
                    <div className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-5 py-6 text-[13px] text-[#6f7282]">
                      {t("emptyPoint")} <SectionJump to="buildings" />
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </PlaceFilterResults>
      </PlaceFilterScope>
    </div>
    </AreaRoomEditorProvider>
  );
}

type AreaRow = {
  id: string;
  name: string;
  description: string | null;
  buildingId: string | null;
  _count: { equipment: number };
  equipment: Array<{ id: string }>;
};

function AreasTable({
  areas,
  canManage,
  canDelete,
  buildings,
  pointScoped = false,
  roomOf,
}: {
  areas: AreaRow[];
  canManage: boolean;
  canDelete: boolean;
  buildings: Array<{ id: string; name: string }>;
  /** Руководитель точки: общие цеха (без точки) — без кнопок правки. */
  pointScoped?: boolean;
  /** Помещение цеха в его объекте — карандаш открывает полное окно помещения. */
  roomOf: (area: AreaRow) => BuildingRoom | null;
}) {
  const t = useTranslations("settingsUi.areasPage");
  return (
    <div className="overflow-x-auto rounded-2xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
      <table className="w-full min-w-[560px] text-[15px]">
        <thead className="bg-[#f8f9fc] text-[13px] text-[#6f7282]">
          <tr>
            <th className="px-6 py-3 text-left font-medium">{t("colName")}</th>
            <th className="px-6 py-3 text-left font-medium">{t("colDescription")}</th>
            <th className="px-6 py-3 text-center font-medium">
              {t("colEquipment")}
            </th>
            {canManage && (
              <th className="w-[100px] px-6 py-3 text-right font-medium">
                {t("colActions")}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {areas.map((area) => (
            <tr
              key={area.id}
              className="border-t border-[#f0f1f8] transition-colors hover:bg-[#fafbff]"
            >
              <td className="px-6 py-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-[#f5f6ff] text-[#5566f6]">
                    <MapPin className="size-4" />
                  </div>
                  <span className="font-medium text-[#0b1024]">
                    {area.name}
                  </span>
                </div>
              </td>
              <td className="px-6 py-4 text-[#6f7282]">
                {areaUserDescription(area.description) ?? "—"}
              </td>
              <td className="px-6 py-4 text-center">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f5f6ff] px-3 py-1 text-[13px] font-medium text-[#5566f6]">
                    <Wrench className="size-3" />
                    {area._count.equipment}
                  </span>
                  {/* QR-наклейки оборудования этого цеха — раньше были кнопкой над
                      списком (2026-12-10: там теперь плакаты помещений). */}
                  {canManage && area.equipment.length > 0 ? (
                    <Link
                      href={`/settings/qr-posters?kind=equipment&layout=sheet&ids=${area.equipment.map((item) => encodeURIComponent(item.id)).join(",")}`}
                      title={t("equipmentQr")}
                      aria-label={t("equipmentQr")}
                      data-area-qr={area.id}
                      className="inline-flex size-8 items-center justify-center rounded-lg text-[#5566f6] transition-colors hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                    >
                      <QrCode className="size-4" />
                    </Link>
                  ) : null}
                </span>
              </td>
              {canManage && (
                <td className="px-6 py-4">
                  {pointScoped && !area.buildingId ? null : (
                  <div className="flex justify-end gap-1">
                    {(() => {
                      // Цех с помещением — полное окно помещения; цех без объекта
                      // (помещения нет) — короткое окно: название и выбор объекта.
                      const room = roomOf(area);
                      return room ? (
                        <AreaRoomEditButton room={room} />
                      ) : (
                        <AreaDialog
                          area={{
                            id: area.id,
                            name: area.name,
                            description: areaUserDescription(area.description),
                            buildingId: area.buildingId,
                          }}
                          buildings={buildings}
                          allowNoPoint={!pointScoped}
                        />
                      );
                    })()}
                    {canDelete && (
                      <DeleteButton
                        id={area.id}
                        endpoint="/api/areas"
                        entityName={t("entityName", { name: area.name })}
                        usageEndpoint={`/api/areas/${area.id}/usage`}
                      />
                    )}
                  </div>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmptyState({ canManage }: { canManage: boolean }) {
  const t = useTranslations("settingsUi.areasPage");
  return (
    <div className="rounded-2xl border border-[#ececf4] bg-white px-8 py-16 text-center shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
      <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#eef1ff]">
        <Building2 className="size-7 text-[#5566f6]" />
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
  );
}
