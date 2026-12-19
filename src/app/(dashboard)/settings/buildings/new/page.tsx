import { forbidden, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { canAdministerOrganization, hasFullWorkspaceAccess } from "@/lib/role-access";
import { db } from "@/lib/db";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import { PointWizard } from "@/components/settings/point-wizard-client";
import { categoryForSphere } from "@/lib/object-categories";
import { namesSeenByNewObject } from "@/lib/equipment-name-scope";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { isPointScoped, staffScopeWhere } from "@/lib/point-scope";
import { getUserDisplayTitle, isManagementRole } from "@/lib/user-roles";
import { ROOM_EDITOR_SELECT } from "@/lib/room-editor-select";
import { wizardDraftKey } from "@/lib/point-wizard-draft";

export const dynamic = "force-dynamic";

/**
 * Мастер «+ Добавить точку» (скан 82, лист 5; 2026-10-18): название и адрес →
 * помещения (типовой набор или «как в другой точке») → оборудование → итог.
 * Права — как у POST /api/settings/buildings (этап 3, AC16): точку заводит
 * «Администратор» всей компании, не руководитель точки.
 */
export default async function NewPointPage() {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  // Шеф, руководитель точки и консультант уровня «просмотр» точки не заводят:
  // кнопок у них нет, а старая ссылка ведёт обратно к списку точек.
  if (!canAdministerOrganization(session.user) || isPointScoped(session.user)) redirect("/settings/buildings");
  const orgId = getActiveOrgId(session);

  const [buildings, equipment, organization, staff] = await Promise.all([
    db.building.findMany({
      where: { organizationId: orgId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        sortOrder: true,
        // Все настройки окна помещения: при копии их можно поправить до создания.
        rooms: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: ROOM_EDITOR_SELECT },
      },
    }),
    db.equipment.findMany({ where: { area: { organizationId: orgId } }, select: { id: true, name: true, area: { select: { buildingId: true } } } }),
    // Сфера организации — заранее выбранная сфера нового объекта.
    db.organization.findUnique({ where: { id: orgId }, select: { type: true, perLocationJournals: true } }),
    // Сотрудники — для карточек помещений и окон оборудования мастера (те же окна,
    // что на странице объекта): «Кто убирает / проверяет», «Кто заполняет по QR».
    db.user.findMany({
      where: { organizationId: orgId, ...ORG_ROSTER_WHERE, ...staffScopeWhere(session.user) },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        role: true,
        positionTitle: true,
        canManageSettings: true,
        buildingIds: true,
        jobPosition: { select: { name: true } },
      },
    }),
  ]);
  // Новый объект — второй и дальше: QR пускает только людей объекта (как на странице объекта).
  const pointsOn = organization?.perLocationJournals === true && buildings.length >= 1;
  const t = await getTranslations("settingsManagement.points.wizard");

  return (
    <DomainMessagesBoundary namespaces={["settingsManagement"]}>
      <div className="space-y-5">
        <SectionPageHeader description={t("description")} />
        <div className="max-w-[860px]">
        <PointWizard
          defaultCategory={categoryForSphere(organization?.type)}
          takenNames={buildings.map((building) => building.name)}
          // Новая точка — последней в меню и переключателе (порядок — sortOrder, затем имя).
          sortOrder={buildings.reduce((max, building) => Math.max(max, building.sortOrder + 1), 0)}
          donors={buildings
            .filter((building) => building.rooms.length > 0)
            .map((building) => ({ id: building.id, name: building.name, rooms: building.rooms }))}
          // Номера «Холодильник 1, 2…» — с единицы на каждом объекте: у объекта
          // свои журналы, занято только общее оборудование (без объекта). Журналы
          // общие — номера сквозные (2026-12-09, src/lib/equipment-name-scope.ts).
          equipmentNames={namesSeenByNewObject(
            equipment.map((item) => ({
              id: item.id,
              name: item.name,
              buildingId: organization?.perLocationJournals ? item.area.buildingId : null,
            })),
          )}
          users={staff}
          fillerOptions={staff.map((user) => ({
            id: user.id,
            name: user.name,
            position: getUserDisplayTitle(user) || null,
            management: isManagementRole(user.role) || user.canManageSettings,
            buildingIds: user.buildingIds,
          }))}
          orgBuildingIds={pointsOn ? buildings.map((building) => building.id) : []}
          storageKey={wizardDraftKey(orgId)}
        />
        </div>
      </div>
    </DomainMessagesBoundary>
  );
}
