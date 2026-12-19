import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listOrganizationBuildings, loadBuildingContext } from "@/lib/active-building";
import { resolvePlaceFilter } from "@/lib/place-filter";
import { positionSuggestionOptionsFor } from "@/lib/sphere-positions";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { canManageWorkspace } from "@/lib/role-access";
import { canGrantManagerRole } from "@/lib/role-grant";
import { staffTargetPermissions, type StaffAllowed, type StaffTargetFacts } from "@/lib/staff-target-guard";
import { loadStaffTargetFactsMany } from "@/lib/staff-target-guard.server";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { StaffPageClient } from "@/components/staff/staff-page-client";
import { managesPointFromOffice } from "@/lib/office-roster";
import { officeManagerNames } from "@/lib/office-roster.server";
import { viewedPointId } from "@/lib/building-scope";
import { buildingInScope, isPointScoped, staffScopeWhere } from "@/lib/point-scope";
import { PinRequestsPanel } from "@/components/staff/pin-requests-panel";
import { listPendingQrPinRequests } from "@/lib/qr-pin-requests";
import { AddOrganizationButton } from "@/components/settings/add-organization-button";
import { normalizeSphere } from "@/lib/org-profile";
import { ArchivedStaffSection } from "@/components/staff/archived-staff-section";
import { loadAccountBilling } from "@/lib/billing.server";
import { BILLING_PAY_HREF } from "@/lib/billing-period";
import { SEATS_PER_POINT, seatUpgradeTarget } from "@/lib/tariff-plans";
import { isMobileAppRequest } from "@/lib/mobile-app-payments";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { PlaceFilterScope } from "@/components/layout/place-filter-scope";
import { expireOrgPointAssignments, loadActiveAssignments, organizationTodayKey } from "@/lib/point-assignments.server";
import { scheduleDateWindow } from "@/lib/staff-schedule-month";
import { resolveStaffAddIntent, resolveStaffEditTarget } from "@/lib/staff-page-intent";
import type { StaffEmployee } from "@/components/staff/staff-types";
import { parseDisabledCodes } from "@/lib/disabled-journals";
import { positionJournalOptions } from "@/lib/journal-access-catalog";
import { loadPositionJournalCodes } from "@/lib/position-journals.server";
import { isPositionJournalsAuto } from "@/lib/position-journals";

/** Журналы с бракеражной комиссией — как на странице «Бракеражная комиссия». */
const COMMISSION_JOURNALS = ["finished_product", "perishable_rejection"] as const;

export const dynamic = "force-dynamic";

export default async function StaffPage({
  searchParams,
}: {
  /**
   * `place` — фильтр «Где работает» (id офиса/точки, `none` или `all`); `add` — сразу открыть добавление в это
   * место (`leader` — руководитель на всю компанию); `edit` — окно правки этого человека (со страницы «Офис»).
   */
  searchParams: Promise<{ place?: string | string[]; add?: string | string[]; edit?: string | string[] }>;
}) {
  const query = await searchParams;
  const t = await getTranslations("settingsUi.usersPage");
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    // Non-managers don't manage staff: explained «no access» inside the layout.
    forbidden();
  }

  const orgId = getActiveOrgId(session);
  // Наблюдатель, контроль-группа и партнёр «на просмотр» открывают список, но
  // только смотрят (этап 3, AC17): ни одной кнопки, которую сервер отклонит.
  const readOnly = !canManageWorkspace(session.user);
  // Роль руководителя выдаёт только «Администратор» (`canGrantManagerRole`);
  // в организации сети сессия уже несёт домашнюю «Роль» (P2-A).
  const canGrantManager = !readOnly && canGrantManagerRole(session.user);
  // Руководитель точки (фаза 2 «Офис и точки») видит людей своих точек.
  const inScope = staffScopeWhere(session.user);
  const pointScoped = isPointScoped(session.user);
  const allowIikoMatching = !pointScoped && canManageWorkspace(session.user) && !!(await db.supplyConnection.findUnique({where:{organizationId_provider:{organizationId:orgId,provider:"iiko"}},select:{id:true}}));
  // Срок замены вышел — вернуть людей на их точки до того, как их показать.
  await expireOrgPointAssignments(orgId);
  const telegramBotUrl = process.env.TELEGRAM_BOT_USERNAME
    ? `https://t.me/${process.env.TELEGRAM_BOT_USERNAME.replace(/^@/, "")}`
    : null;
  const scheduleWindow = scheduleDateWindow(new Date());

  const [
    organization,
    positions,
    employees,
    workOffDays,
    vacations,
    sickLeaves,
    dismissals,
    tasksflowIntegration,
  ] =
    await Promise.all([
      db.organization.findUnique({
        where: { id: orgId },
        // `type` — сфера организации (см. src/lib/org-profile.ts):
        // из неё берём подсказки типовых должностей.
        select: { id: true, name: true, type: true, perLocationJournals: true, disabledJournalCodes: true },
      }),
      db.jobPosition.findMany({
        where: { organizationId: orgId },
        orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      }),
      db.user.findMany({
        where: { organizationId: orgId, archivedAt: null, ...inScope },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          contactEmail: true,
          phone: true,
          telegramChatId: true,
          jobPositionId: true,
          positionTitle: true,
          role: true,
          isActive: true,
          isRoot: true,
          archivedAt: true,
          weeklyDaysOff: true,
          qrPinHash: true,
          buildingIds: true,
          managedBuildingIds: true,
          primaryBuildingId: true,
          canEditBrakerageDishes: true,
          keepsCoreJournals: true,
          canManageSettings: true,
          qrAccess: true,
          permissionPreset: true,
        },
      }),
      // Только то, что сетка может показать (±12 месяцев), а не всю историю.
      db.staffWorkOffDay.findMany({
        where: {
          user: { organizationId: orgId, ...inScope },
          date: { gte: scheduleWindow.from, lt: scheduleWindow.to },
        },
        select: { userId: true, date: true, kind: true },
      }),
      db.staffVacation.findMany({
        where: { user: { organizationId: orgId, ...inScope } },
        orderBy: { dateFrom: "asc" },
        include: {
          user: { select: { name: true, jobPositionId: true, positionTitle: true, role: true, isRoot: true, canManageSettings: true } },
        },
      }),
      db.staffSickLeave.findMany({
        where: { user: { organizationId: orgId, ...inScope } },
        orderBy: { dateFrom: "asc" },
        include: {
          user: { select: { name: true, jobPositionId: true, positionTitle: true, role: true, isRoot: true, canManageSettings: true } },
        },
      }),
      db.staffDismissal.findMany({
        where: { user: { organizationId: orgId, ...inScope } },
        orderBy: { date: "desc" },
        include: {
          user: { select: { name: true, jobPositionId: true, positionTitle: true, role: true, isRoot: true, canManageSettings: true } },
        },
      }),
      // Промо TasksFlow в форме добавления сотрудника показываем только
      // тем, у кого интеграции ещё нет — подключённым рекламировать нечего.
      db.tasksFlowIntegration.findUnique({
        where: { organizationId: orgId },
        select: { id: true },
      }),
    ]);

  // Кнопки у каждого человека — по тому же правилу, что у маршрутов (этап 3,
  // AC17, `staffTargetPermissions`): шеф не видит «Изменить», Telegram, ПИН и
  // увольнение у руководителя, никто, кроме самого владельца аккаунта, — его
  // вход и увольнение. Владельцы аккаунта — одним запросом.
  const staffFacts: Map<string, StaffTargetFacts> = await loadStaffTargetFactsMany([
    ...employees,
    ...[...vacations, ...sickLeaves, ...dismissals].map((row) => ({
      id: row.userId,
      role: row.user.role,
      isRoot: row.user.isRoot,
      canManageSettings: row.user.canManageSettings,
    })),
  ]);
  const NO_ACTIONS: StaffAllowed = { edit: false, access: false, deactivate: false };
  const allowedFor = (userId: string): StaffAllowed => {
    const facts = staffFacts.get(userId);
    return readOnly || !facts ? NO_ACTIONS : staffTargetPermissions(session.user, facts);
  };

  // Подсказки должностей — свои для каждой сферы (ресторану «Су-шеф» и
  // «Бариста», производству «Оператор линии»), минус те, что уже
  // заведены: предлагать «Повар», когда «Повар» уже есть, бессмысленно.
  const sphere = normalizeSphere(organization?.type);
  const existingPositionNames = positions.map((p) => p.name);
  // Точки: список для чипов «Точки» в диалогах сотрудника. Руководителю
  // точки — только его точки (офиса среди них нет).
  const allBuildings = await listOrganizationBuildings(orgId);
  const staffBuildings = allBuildings.filter((building) =>
    buildingInScope(session.user, building.id),
  );
  const [assignments, todayKey, buildingContext] = await Promise.all([
    loadActiveAssignments(orgId),
    organizationTodayKey(orgId),
    loadBuildingContext(session),
  ]);

  // Сотрудники — по точке из шапки (владелец, 2026-11-11: «должны быть
  // сотрудники по выбранной точке»): офис или «Вся организация» в шапке — все.
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;
  const showPlaceFilter = organization?.perLocationJournals === true && staffBuildings.length >= 2;
  const place = resolvePlaceFilter({
    // Точку выбирают только в шапке (владелец, 2026-11-18: «смену точек —
    // только сверху»); своих чипов «Где работает» у списка больше нет.
    requested: null,
    places: staffBuildings.map((building) => building.id),
    hasNone: true,
    headerPointId: showPlaceFilter ? viewedPointId(buildingContext) : null,
  });
  // Новый сотрудник по умолчанию — в точку из шапки; «Вся организация» — без места.
  const defaultPlaceId = place && place !== "none" ? place : null;
  // `?add=` — офис, объект или `leader` (руководитель на всю компанию, 2026-12-01).
  const initialAdd = resolveStaffAddIntent(one(query.add), staffBuildings);
  // `?edit=` — карточка руководителя со страницы «Офис»: ищем среди всех видимых
  // руководителю людей, до фильтра места — человека офиса не прячет объект в шапке.
  const editTarget = resolveStaffEditTarget(one(query.edit), employees);
  // Сотрудник без точки — общий, как цех без точки: виден на каждой точке
  // (чипа «Без места» больше нет, иначе таких людей видно только из «Вся
  // организация»; мастер первого входа заводит сотрудников без точки).
  // Руководитель объекта из офиса (2026-12-13) виден и в списке своего объекта.
  const placeOf = (u: { buildingIds: string[]; managedBuildingIds: string[] }) =>
    place === null
      ? true
      : place === "none"
        ? u.buildingIds.length === 0
        : // Руководителю точки — только его люди, как раньше.
          (!pointScoped && u.buildingIds.length === 0) ||
          u.buildingIds.includes(place) ||
          (!pointScoped && managesPointFromOffice(allBuildings, u, place));

  // Scoped managers see the same names as on the point page, outside the editable roster.
  const scopedPoint = pointScoped ? place ?? (staffBuildings.length === 1 ? staffBuildings[0].id : null) : null;
  const officeNames = scopedPoint && staffBuildings.some((b) => b.id === scopedPoint)
    ? await officeManagerNames(orgId, allBuildings, scopedPoint)
    : [];
  const tPoint = await getTranslations("settingsManagement.points.staff");

  const toStaffEmployee = (u: (typeof employees)[number]): StaffEmployee => ({
    id: u.id,
    name: u.name,
    email: u.email,
    contactEmail: u.contactEmail,
    phone: u.phone,
    jobPositionId: u.jobPositionId,
    positionTitle: u.positionTitle,
    role: u.role,
    isActive: u.isActive,
    isRoot: u.isRoot,
    isSelf: u.id === session.user.id,
    telegramLinked: Boolean(u.telegramChatId),
    weeklyDaysOff: u.weeklyDaysOff,
    buildingIds: u.buildingIds,
    managedBuildingIds: u.managedBuildingIds,
    primaryBuildingId: u.primaryBuildingId,
    pointAssignment: assignments.get(u.id) ?? null,
    hasQrPin: Boolean(u.qrPinHash),
    canEditBrakerageDishes: u.canEditBrakerageDishes,
    keepsCoreJournals: u.keepsCoreJournals,
    canManageSettings: u.canManageSettings,
    qrAccess: u.qrAccess,
    permissionPreset: u.permissionPreset,
    isAccountOwner: staffFacts.get(u.id)?.isAccountOwner ?? false,
    allowed: allowedFor(u.id),
  });

  const positionSuggestions = {
    management: positionSuggestionOptionsFor(
      sphere,
      "management",
      existingPositionNames
    ),
    staff: positionSuggestionOptionsFor(sphere, "staff", existingPositionNames),
    commission: [
      { id: "commission_member", name: "Член бракеражной комиссии" },
      { id: "commission_chair", name: "Председатель бракеражной комиссии" },
      { id: "commission_medical", name: "Медицинский работник" },
    ].filter(({ name }) => !existingPositionNames.includes(name)),
  };

  // Заводить новые точки может только владелец аккаунта: организации
  // делят тариф и лимит мест. Приглашённому руководителю кнопку даже не
  // показываем — отказ по клику выглядел бы как поломка.
  // Запросы PIN с QR-страниц: сотрудник придумал PIN, руководитель одобряет.
  // Смотрящему панели нет; «Одобрить» и «Отклонить» — у тех, кому сервер даст
  // выдать PIN (`canApprove`, право «вход» по человеку).
  const pendingPinRequests = readOnly ? [] : await listPendingQrPinRequests(orgId, session.user);

  const ownedAccount = await db.account.findUnique({
    where: { ownerUserId: session.user.id },
    select: { id: true, _count: { select: { organizations: true } } },
  });

  // «Архив»: вернуть сотрудников (в том числе после перехода на
  // бесплатный тариф). Уволенные по графику — во вкладке «Увольнения».
  const [archived, billing, inMobileApp] = await Promise.all([
    db.user.findMany({
      where: { organizationId: orgId, archivedAt: { not: null }, isRoot: false, dismissal: { is: null }, ...inScope },
      orderBy: [{ archivedAt: "desc" }, { name: "asc" }],
      take: 300,
      select: {
        id: true,
        name: true,
        positionTitle: true,
        archivedAt: true,
        jobPosition: { select: { name: true } },
        role: true,
        isRoot: true,
        canManageSettings: true,
      },
    }),
    loadAccountBilling(orgId).catch(() => null),
    isMobileAppRequest(),
  ]);
  // Архив и запросы PIN — те же факты (роль, владелец аккаунта) для кнопок.
  const extraFacts = await loadStaffTargetFactsMany([
    ...archived,
    ...pendingPinRequests.map((request) => request.requester),
  ]);
  for (const [id, facts] of extraFacts) staffFacts.set(id, facts);
  const pinRequests = pendingPinRequests.map(({ requester: _requester, ...request }) => ({
    ...request,
    canApprove: allowedFor(request.userId).access,
  }));
  const seatsFull =
    billing?.state.seatLimit != null && billing.state.activeUsers >= billing.state.seatLimit;
  // Места заняты — следующий тариф; у «Премиума» — больше по согласованию.
  const seatsUpgrade = billing ? seatUpgradeTarget(billing.state.tier) : null;
  const seatsUsed = billing?.state.activeUsers ?? 0;
  const seatsLimit = billing?.state.seatLimit ?? null;
  // Заметка под шапкой «Сотрудников»: в приложении WeSetup — только факт.
  const seatsBanner =
    seatsFull && seatsLimit !== null
      ? {
          text: inMobileApp
            ? t("seatsBannerApp", { used: seatsUsed, limit: seatsLimit })
            : seatsUpgrade === "standard"
              ? t("seatsBannerToStandard", { used: seatsUsed, limit: seatsLimit, seats: SEATS_PER_POINT.standard })
              : seatsUpgrade === "premium"
                ? t("seatsBannerToPremium", { used: seatsUsed, limit: seatsLimit, seats: SEATS_PER_POINT.premium })
                : t("seatsBannerContact", { used: seatsUsed, limit: seatsLimit, seats: SEATS_PER_POINT.premium }),
          action: inMobileApp
            ? null
            : seatsUpgrade
              ? {
                  kind: "pay" as const,
                  href: `${BILLING_PAY_HREF}#tariffs`,
                  label: seatsUpgrade === "standard" ? t("seatsBannerCtaStandard") : t("seatsBannerCtaPremium"),
                }
              : { kind: "contact" as const, subject: t("contactSubject"), label: t("contact") },
        }
      : null;

  // «Добавить» в колонке «Комиссия» — окно комиссии включённых бракеражных
  // журналов; оба выключены — всё равно готовой продукции (состав хранится).
  const disabledCodes = parseDisabledCodes(organization?.disabledJournalCodes);
  const enabledCommissionCodes = COMMISSION_JOURNALS.filter((code) => !disabledCodes.has(code));
  const commissionCodes = enabledCommissionCodes.length > 0 ? [...enabledCommissionCodes] : ["finished_product"];
  // Журналы человека — из его должности (2026-12-15): строка «Журналы
  // должности» в окнах сотрудника и выбор журналов в окне должности.
  const positionJournalCodes = await loadPositionJournalCodes(orgId);
  const journalCatalog = positionJournalOptions(disabledCodes);

  return (
    <DomainMessagesBoundary namespaces={["staffManagement", "journals","importCenter"]}>
    <>
    {readOnly ? null : <PinRequestsPanel initial={pinRequests} />}
    {/* Чипы «Где работает» и список сотрудников — одна область: нажатие на
        чип — скелет списка до прихода данных места (2026-10-29). */}
    <PlaceFilterScope>
    {officeNames.length > 0 ? (
      <p className="mb-3 text-[13px] text-[#6f7282]">{tPoint("officeManagers", { names: officeNames.join(", ") })}</p>
    ) : null}
    <StaffPageClient
      initialAdd={initialAdd}
      // `?edit=` открывает окно правки только тому, кому сервер даст её сохранить.
      initialEdit={editTarget && allowedFor(editTarget.id).edit ? toStaffEmployee(editTarget) : null}
      seatsBanner={seatsBanner}
      positionSuggestions={positionSuggestions}
      buildings={staffBuildings}
      perLocationJournals={organization?.perLocationJournals === true}
      activeBuildingId={defaultPlaceId}
      todayKey={todayKey}
      hasTasksflowIntegration={Boolean(tasksflowIntegration)}
      allowIikoMatching={allowIikoMatching}
      canEditPositions={!pointScoped && !readOnly}
      viewer={{ readOnly, canGrantManager }}
      commissionCodes={commissionCodes}
      journalCatalog={journalCatalog}
      organization={{
        id: organization?.id ?? orgId,
        name: organization?.name ?? t("organizationFallback"),
      }}
      telegramBotUrl={telegramBotUrl}
      positions={positions.map((p) => ({
        id: p.id,
        categoryKey: (p.categoryKey === "management" || p.categoryKey === "commission" ? p.categoryKey : "staff") as
          | "management"
          | "staff"
          | "commission",
        name: p.name,
        sortOrder: p.sortOrder,
        plannedHeadcount: p.plannedHeadcount ?? null,
        journalCodes: positionJournalCodes.get(p.id) ?? [],
        journalsAuto: isPositionJournalsAuto(p.journalsAuto, (positionJournalCodes.get(p.id) ?? []).length),
      }))}
      employees={employees.filter(placeOf).map(toStaffEmployee)}
      workOffDays={workOffDays.map((w) => ({
        userId: w.userId,
        date: w.date.toISOString().slice(0, 10),
        kind: w.kind === "work" ? ("work" as const) : ("off" as const),
      }))}
      vacations={vacations.map((v) => ({
        id: v.id,
        userId: v.userId,
        userName: v.user.name,
        jobPositionId: v.user.jobPositionId,
        positionLabel: v.user.positionTitle || "—",
        positionRoleCode: v.user.positionTitle ? null : v.user.role,
        dateFrom: v.dateFrom.toISOString().slice(0, 10),
        dateTo: v.dateTo.toISOString().slice(0, 10),
        canDelete: allowedFor(v.userId).edit,
      }))}
      sickLeaves={sickLeaves.map((s) => ({
        id: s.id,
        userId: s.userId,
        userName: s.user.name,
        jobPositionId: s.user.jobPositionId,
        positionLabel: s.user.positionTitle || "—",
        positionRoleCode: s.user.positionTitle ? null : s.user.role,
        dateFrom: s.dateFrom.toISOString().slice(0, 10),
        dateTo: s.dateTo.toISOString().slice(0, 10),
        canDelete: allowedFor(s.userId).edit,
      }))}
      dismissals={dismissals.map((d) => ({
        id: d.id,
        userId: d.userId,
        userName: d.user.name,
        jobPositionId: d.user.jobPositionId,
        positionLabel: d.user.positionTitle || "—",
        positionRoleCode: d.user.positionTitle ? null : d.user.role,
        date: d.date.toISOString().slice(0, 10),
        canDelete: allowedFor(d.userId).deactivate,
      }))}
    />
    </PlaceFilterScope>
    <ArchivedStaffSection
      employees={archived.map((u) => ({
        id: u.id,
        name: u.name,
        position: u.jobPosition?.name?.trim() || u.positionTitle?.trim() || null,
        archivedAt: (u.archivedAt ?? new Date()).toISOString(),
        canRestore: allowedFor(u.id).deactivate,
      }))}
      readOnly={readOnly}
      seatsNote={
        seatsFull && billing?.state.seatLimit != null
          ? inMobileApp
            ? t("seatsBannerApp", { used: seatsUsed, limit: billing.state.seatLimit })
            : seatsUpgrade === "standard"
              ? t("seatsNote", { limit: billing.state.seatLimit, seats: SEATS_PER_POINT.standard })
              : seatsUpgrade === "premium"
                ? t("seatsNotePremium", { limit: billing.state.seatLimit, seats: SEATS_PER_POINT.premium })
                : t("seatsNoteContact", { limit: billing.state.seatLimit, seats: SEATS_PER_POINT.premium })
          : null
      }
      payHref={seatsFull && !inMobileApp && seatsUpgrade ? BILLING_PAY_HREF : null}
      payLabel={seatsUpgrade === "standard" ? t("seatsBannerCtaStandard") : t("seatsBannerCtaPremium")}
      contactSupport={seatsFull && !seatsUpgrade && !inMobileApp}
    />
    {ownedAccount ? (
      <div className="mt-6">
        <AddOrganizationButton
          currentSphere={sphere}
          currentId={orgId}
          currentName={organization?.name ?? ""}
          organizationsCount={ownedAccount._count.organizations}
        />
      </div>
    ) : null}
    </>
    </DomainMessagesBoundary>
  );
}
