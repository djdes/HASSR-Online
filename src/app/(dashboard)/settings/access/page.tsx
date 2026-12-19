import { forbidden } from "next/navigation";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isPositionJournalsAuto } from "@/lib/position-journals";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { ALL_PRESETS, presetCapabilitiesFor } from "@/lib/permission-presets";
import { resolveObserverSections } from "@/lib/observer-access";
import { canAdministerOrganization, hasFullWorkspaceAccess } from "@/lib/role-access";
import { decideStaffTargetAction } from "@/lib/staff-target-guard";
import { loadStaffTargetFactsMany } from "@/lib/staff-target-guard.server";
import { positionCategoryOf } from "@/lib/staffing";
import {
  ACCESS_SECTIONS,
  personPreset,
  personSections,
  presetHolders,
  presetSections,
} from "@/lib/staff-access-overview";
import { isManagementRole } from "@/lib/user-roles";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { AccessPageClient } from "@/components/staff/access-page-client";
import { MasterCabinetAccessCard } from "@/components/settings/master-cabinet-access-card";
import { listAccountCabinetsAccess } from "@/lib/master-cabinet-access";
import { pointScopeForUser, scopeBuildingIds } from "@/lib/building-scope";

export const dynamic = "force-dynamic";

/**
 * «Доступ и права» — одна страница вместо четырёх (скан 82, лист 4): наборы
 * прав и кто их получает, набор у каждого сотрудника, какие разделы меню он
 * видит, сводка по журналам и видимости коллег. Подробные редакторы —
 * прежние страницы (`/settings/journal-access`, `/settings/journals-by-position`,
 * `/settings/role-presets`): ссылки на них — с теми же правами, что у самих
 * страниц. Права задаёт «Роль»; старая страница «Права доступа» снята (AC15),
 * её блок «Мастер-кабинеты» — здесь.
 */
export default async function AccessPage() {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  // Роль человеку и «Настроить роли» — «Администратору» (как API и
  // /settings/role-presets); партнёр на просмотр — не он (этап 3, AC17).
  const canChangePresets = canAdministerOrganization(session.user);
  // «Мастер-кабинеты» — доступом управляет владелец аккаунта, и только
  // «Администратор» (блок переехал со снятой страницы «Права доступа», AC15).
  const ownedAccount = canChangePresets
    ? await db.account.findUnique({ where: { ownerUserId: session.user.id }, select: { id: true } })
    : null;
  const cabinetsAccess = ownedAccount ? await listAccountCabinetsAccess(session.user.id).catch(() => null) : null;

  const activeCodes = ACTIVE_JOURNAL_CATALOG.map((journal) => journal.code);
  const [organization, positions, users, journalGrants, checklistRows] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        presetCapabilitiesJson: true,
        observerSections: true,
        // Руководитель точки (фаза 2 «Офис и точки») видит меньше разделов.
        perLocationJournals: true,
        buildings: { select: { id: true, kind: true } },
      },
    }),
    db.jobPosition.findMany({
      where: { organizationId },
      orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        categoryKey: true,
        visibleUserIds: true,
        journalsAuto: true,
        _count: { select: { users: { where: { isActive: true, archivedAt: null } } } },
      },
    }),
    db.user.findMany({
      where: { organizationId, isActive: true, archivedAt: null, isRoot: false },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        role: true,
        canManageSettings: true,
        permissionPreset: true,
        observerSections: true,
        positionTitle: true,
        journalAccessMigrated: true,
        buildingIds: true,
        managedBuildingIds: true,
        jobPosition: { select: { name: true, categoryKey: true } },
      },
    }),
    // Как на «Должность × журнал»: считаются только журналы из каталога.
    db.jobPositionJournalAccess.findMany({
      where: { organizationId, template: { code: { in: activeCodes } } },
      select: { jobPositionId: true },
    }),
    db.userJournalAccess.findMany({
      where: { user: { organizationId }, templateCode: CHECKLIST_CODE },
      select: { userId: true, templateCode: true, canRead: true, canWrite: true, canFinalize: true },
    }),
  ]);

  const overrides =
    organization?.presetCapabilitiesJson &&
    typeof organization.presetCapabilitiesJson === "object" &&
    !Array.isArray(organization.presetCapabilitiesJson)
      ? (organization.presetCapabilitiesJson as Record<string, string[]>)
      : null;

  const positionName = (user: (typeof users)[number]) =>
    user.jobPosition?.name?.trim() || user.positionTitle?.trim() || null;
  const holders = presetHolders(
    users.map((user) => ({
      role: user.role,
      permissionPreset: user.permissionPreset,
      positionName: positionName(user),
      positionCategoryKey: user.jobPosition?.categoryKey ?? null,
    }))
  );
  const checklistByUser = new Map(checklistRows.map((row) => [row.userId, row]));
  // «Изменить» у человека — только там, где сервер примет смену роли:
  // то же правило, что у POST /api/staff/[id]/preset (`staffTargetRefusal`,
  // вид «deactivate»): руководителя — только тот, кто выдаёт руководство,
  // владельца аккаунта — только он сам (этап 3, AC17).
  const targetFacts = canChangePresets ? await loadStaffTargetFactsMany(users) : null;
  const presetChangeAllowed = (userId: string) => {
    const facts = targetFacts?.get(userId);
    return facts ? decideStaffTargetAction(session.user, facts, "deactivate") === null : false;
  };

  const people = users.map((user) => {
    const preset = personPreset({ ...user, positionCategoryKey: user.jobPosition?.categoryKey ?? null });
    return {
      id: user.id,
      name: user.name,
      position: positionName(user),
      role: user.role,
      isManager:
        positionCategoryOf(user.jobPosition?.categoryKey) === "management" || isManagementRole(user.role),
      effective: preset.effective,
      byPosition: preset.byPosition,
      manual: preset.manual,
      explicit: preset.explicit,
      isSelf: user.id === session.user.id,
      canChange: presetChangeAllowed(user.id),
      sections: personSections(
        {
          id: user.id,
          role: user.role,
          permissionPreset: user.permissionPreset,
          checklistAcl: { migrated: user.journalAccessMigrated, row: checklistByUser.get(user.id) },
          observerSections: resolveObserverSections(user.observerSections, organization?.observerSections),
          pointScope: pointScopeForUser({
            enabled: organization?.perLocationJournals === true,
            buildings: organization?.buildings ?? [],
            userBuildingIds: scopeBuildingIds(organization?.buildings ?? [], user.buildingIds, user.managedBuildingIds),
          }),
        },
        overrides
      ),
    };
  });

  const grantsByPosition = new Map<string, number>();
  for (const grant of journalGrants) {
    grantsByPosition.set(grant.jobPositionId, (grantsByPosition.get(grant.jobPositionId) ?? 0) + 1);
  }

  return (
    <DomainMessagesBoundary namespaces={["staffPages", "staffManagement", "productionControl"]}>
      <div className="space-y-4">
        <AccessPageClient
          canChangePresets={canChangePresets}
          sections={[...ACCESS_SECTIONS]}
          presets={ALL_PRESETS.map((preset) => ({
            value: preset,
            capabilities: presetCapabilitiesFor(preset, overrides),
            holders: holders[preset],
            sections: presetSections(preset, overrides, resolveObserverSections(null, organization?.observerSections)),
          }))}
          people={people}
          journals={{
            total: activeCodes.length,
            // Сотрудники с личным списком журналов (руководство видит все журналы).
            personal: users.filter((user) => user.journalAccessMigrated && !isManagementRole(user.role)).length,
            positions: positions.map((position) => ({
              id: position.id,
              name: position.name,
              categoryKey: positionCategoryOf(position.categoryKey),
              people: position._count.users,
              journals: grantsByPosition.get(position.id) ?? 0,
              auto: isPositionJournalsAuto(position.journalsAuto, grantsByPosition.get(position.id) ?? 0),
            })),
          }}
          visibility={{
            total: positions.length,
            configured: positions
              .filter((position) => position.visibleUserIds.length > 0)
              .map((position) => ({ id: position.id, name: position.name, sees: position.visibleUserIds.length })),
          }}
        />
        {cabinetsAccess ? <MasterCabinetAccessCard initial={cabinetsAccess} /> : null}
      </div>
    </DomainMessagesBoundary>
  );
}
