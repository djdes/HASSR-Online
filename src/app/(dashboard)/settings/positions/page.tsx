import { forbidden } from "next/navigation";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { isManagementRole } from "@/lib/user-roles";
import { computeStaffing, positionCategoryOf } from "@/lib/staffing";
import { parseDisabledCodes } from "@/lib/disabled-journals";
import { positionJournalOptions } from "@/lib/journal-access-catalog";
import { loadPositionJournalCodes } from "@/lib/position-journals.server";
import { isPositionJournalsAuto } from "@/lib/position-journals";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { PositionsPageClient } from "@/components/staff/positions-page-client";

export const dynamic = "force-dynamic";

/**
 * «Должности» — штатное расписание организации (скан 82, лист 4,
 * «Справочники»): должности по категориям и сколько людей на каждой.
 * «Занято N из M» и штатная численность на сайте не показываются (владелец,
 * 2026-12-13: «мы не ограничиваем»). Данные — те же, что отдаёт `GET /api/positions` (`computeStaffing`);
 * правки — через `/api/positions*`.
 *
 * Журналы человека — из его должности (2026-12-15): в окне должности их
 * выбирают, в строке видно, сколько выбрано. `?edit=<id>` («Настроить» из
 * окон сотрудника) сразу открывает окно этой должности.
 */
export default async function PositionsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string | string[] }>;
}) {
  const query = await searchParams;
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  // Создать, переименовать, удалить и переставить разрешает API `/api/positions*` —
  // то же правило; остальным страница только показывает.
  const canManage = isManagementRole(session.user.role) || session.user.isRoot === true;

  const [positions, members, journalCodes, organization] = await Promise.all([
    db.jobPosition.findMany({
      where: { organizationId },
      orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, categoryKey: true, sortOrder: true, plannedHeadcount: true, journalsAuto: true },
    }),
    db.user.findMany({
      where: { organizationId, archivedAt: null, isActive: true, jobPositionId: { not: null } },
      select: { jobPositionId: true, isActive: true, archivedAt: true },
    }),
    loadPositionJournalCodes(organizationId),
    db.organization.findUnique({ where: { id: organizationId }, select: { disabledJournalCodes: true } }),
  ]);
  const staffing = computeStaffing(positions, members);
  const autoById = new Map(positions.map((position) => [position.id, position.journalsAuto]));
  const disabledCodes = parseDisabledCodes(organization?.disabledJournalCodes);
  const journalCatalog = positionJournalOptions(disabledCodes);
  const editParam = Array.isArray(query.edit) ? query.edit[0] : query.edit;
  const initialEditId = editParam && positions.some((position) => position.id === editParam) ? editParam : null;

  return (
    <DomainMessagesBoundary namespaces={["staffPages", "staffManagement", "journals"]}>
      <PositionsPageClient
        canManage={canManage}
        journalCatalog={journalCatalog}
        initialEditId={canManage ? initialEditId : null}
        totals={staffing.totals}
        positions={staffing.positions.map((position) => ({
          id: position.id,
          name: position.name,
          categoryKey: positionCategoryOf(position.categoryKey),
          sortOrder: position.sortOrder,
          plannedHeadcount: position.plannedHeadcount,
          occupied: position.occupied,
          vacancies: position.vacancies,
          overstaffed: position.overstaffed,
          journalCodes: journalCodes.get(position.id) ?? [],
          journalsAuto: isPositionJournalsAuto(
            autoById.get(position.id) ?? null,
            (journalCodes.get(position.id) ?? []).length
          ),
        }))}
      />
    </DomainMessagesBoundary>
  );
}
