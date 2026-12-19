import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageHeader, PageHeaderStat } from "@/components/ui/page-header";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canManageWorkspace, hasFullWorkspaceAccess } from "@/lib/role-access";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { isPointScoped } from "@/lib/point-scope";
import { getViewedPointId, listPersonBuildings } from "@/lib/active-building";
import { isOfficeBuilding } from "@/lib/building-scope";
import { kioskBindingNames } from "@/lib/kiosk-points";
import { visibleStaffWhere } from "@/lib/people-scope.server";
import { staffTargetPermissions, type StaffTargetFacts } from "@/lib/staff-target-guard";
import { loadStaffTargetFactsMany } from "@/lib/staff-target-guard.server";

import { KioskClient, type KioskDeviceRow, type KioskEmployeeRow } from "./kiosk-client";

export const dynamic = "force-dynamic";

/**
 * Общий планшет: руководитель привязывает планшеты и выдаёт сотрудникам
 * 4-значные ПИН. На планшете сотрудник выбирает себя, вводит ПИН и
 * подписывает записи в журналах своим именем.
 */
export default async function KioskSettingsPage() {
  const t = await getTranslations("settingsUi.kioskPage");
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  // Партнёр «просмотр», наблюдатель и контроль-группа видят страницу без кнопок
  // (этап 3): то же правило, что у API планшетов и ПИН.
  const readOnly = !canManageWorkspace(session.user);
  const orgId = getActiveOrgId(session);
  // Точка в шапке (аудит 2026-11-01): планшеты точки и общие, люди точки —
  // у руководства с выбранной точкой тоже, не только у руководителя точки.
  const viewedPoint = await getViewedPointId(session);

  const [org, devices, employees, personBuildings, orgBuildings] = await Promise.all([
    db.organization.findUnique({
      where: { id: orgId },
      select: { kioskEnabled: true, kioskIdleLockSeconds: true, kioskPhotoRequired: true },
    }),
    // Руководитель точки видит планшеты и людей только своих точек (аудит точек, 2026-11-01).
    db.kioskDevice.findMany({
      where: {
        organizationId: orgId,
        revokedAt: null,
        // Планшет нескольких объектов (2026-12-15) — по любому из своих объектов.
        AND: [
          ...(isPointScoped(session.user)
            ? [{ OR: [{ buildingId: { in: session.user.pointScope ?? [] } }, { buildingIds: { hasSome: session.user.pointScope ?? [] } }] }]
            : []),
          ...(viewedPoint ? [{ OR: [{ buildingId: viewedPoint }, { buildingIds: { has: viewedPoint } }, { buildingId: null }] }] : []),
        ],
      },
      select: { id: true, label: true, lastSeenAt: true, createdAt: true, buildingId: true, buildingIds: true },
      orderBy: { createdAt: "desc" },
    }),
    db.user.findMany({
      // Оба условия занимают `AND` — объединяем, а не перезаписываем.
      where: { organizationId: orgId, AND: [ORG_ROSTER_WHERE, await visibleStaffWhere(session)] },
      select: { id: true, name: true, positionTitle: true, qrPinHash: true, role: true, isRoot: true, canManageSettings: true },
      orderBy: { name: "asc" },
    }),
    // Объекты для привязки нового планшета (у руководителя точки — его объекты).
    listPersonBuildings(session),
    // Названия объектов — подписать, к чему привязан каждый планшет.
    db.building.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }),
  ]);
  const buildingNames = new Map(orgBuildings.map((building) => [building.id, building.name]));
  // Офис — не объект: планшет привязывают к объектам или ко всей организации.
  const objects = personBuildings.filter((building) => !isOfficeBuilding(building)).map(({ id, name }) => ({ id, name }));

  const deviceRows: KioskDeviceRow[] = devices.map((d) => ({
    id: d.id,
    label: d.label,
    lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
    objects: kioskBindingNames(d, buildingNames),
  }));
  // ПИН — право «вход» по человеку (P3-R22): кнопки «Показать»/«Выдать» — только
  // у тех, кому API `/api/staff/[id]/qr-pin` его выдаст.
  const staffFacts = readOnly ? new Map<string, StaffTargetFacts>() : await loadStaffTargetFactsMany(employees);
  const employeeRows: KioskEmployeeRow[] = employees.map((e) => {
    const facts = staffFacts.get(e.id);
    return {
      id: e.id,
      name: e.name,
      positionTitle: e.positionTitle,
      hasPin: Boolean(e.qrPinHash),
      canManagePin: !readOnly && facts !== undefined && staffTargetPermissions(session.user, facts).access,
    };
  });
  const withoutPin = employeeRows.filter((e) => !e.hasPin).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={<PageHeaderStat tone={withoutPin > 0 ? "warn" : "ok"}>{withoutPin > 0 ? t("withoutPin", { count: withoutPin }) : t("allHavePin")}</PageHeaderStat>}
      />
      <KioskClient
        idleLockSeconds={org?.kioskIdleLockSeconds ?? 90}
        photoRequired={org?.kioskPhotoRequired ?? false}
        devices={deviceRows}
        employees={employeeRows}
        objects={objects}
        pointScoped={isPointScoped(session.user)}
        viewedPointId={viewedPoint}
        readOnly={readOnly}
      />
    </div>
  );
}
