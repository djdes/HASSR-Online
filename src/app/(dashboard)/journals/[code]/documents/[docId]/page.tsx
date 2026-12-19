import Link from "next/link";
import { captureAcceptanceSource } from "@/lib/acceptance-source.server";
import { loadAcceptanceSources } from "@/lib/acceptance-sources.server";
import { aclActorFromSession, canWriteJournal, hasJournalAccess } from "@/lib/journal-acl";
import { canAdministerOrganization, canManageWorkspace, isReadOnlyViewer } from "@/lib/role-access";
import { captureStaffTrainingSource } from "@/lib/staff-training-source.server";
import { captureMaintenanceSource } from "@/lib/equipment-maintenance-presentation";
import { getTranslations } from "next-intl/server";
import { capturePpeSource, capturePpeTitle } from "@/lib/ppe-issuance-presentation";
import { captureAcceptanceSummarySource, bindAcceptanceSummarySource, captureAcceptanceOrganizationFallbackSuffix } from "@/lib/acceptance-document-presentation";
import { captureAuditProtocolTitle, captureAuditProtocolConfig } from "@/lib/audit-protocol-presentation";
import { auditProtocolConfigSourceIdentity } from "@/lib/audit-protocol-source.server";
import { auditPlanConfigWithDisplay, auditPlanOrganizationFallback } from "@/lib/audit-plan-presentation";
import { captureAuditReportTitle } from "@/lib/audit-report-presentation";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { cache, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { journalDocumentVisible } from "@/lib/journal-document-visible";
import { JournalStaleCopyGuard } from "@/components/journals/journal-stale-copy-guard";
import { JournalStaleCopyBoundary } from "@/components/journals/journal-stale-copy-boundary";
import { buildEntryDigests, buildPageConfigDigest } from "@/lib/stale-copy-merge";
import { isBrakerageJournalCode } from "@/lib/brakerage-row-merge";
import { carryAutoFillUndo } from "@/lib/journal-autofill-undo";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { normalizeJournalStaffBoundConfig } from "@/lib/journal-staff-binding";
import { TrackedDocumentClient } from "@/components/journals/tracked-document-client";
import { ScanJournalDocumentClient } from "@/components/journals/scan-journal-document-client";
import { ColdEquipmentDocumentClient } from "@/components/journals/cold-equipment-document-client";
import { getColdSensorAutoFillStatus } from "@/lib/cold-sensor-autofill.server";
import { isControlGroupMember } from "@/lib/permission-presets";
import { isPointScoped } from "@/lib/point-scope";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  normalizeColdEquipmentDocumentConfig,
  normalizeColdEquipmentEntryData,
} from "@/lib/cold-equipment-document";
import { ClimateDocumentClient } from "@/components/journals/climate-document-client";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  normalizeClimateDocumentConfig,
  normalizeClimateEntryData,
} from "@/lib/climate-document";
import { CleaningDocumentClient } from "@/components/journals/cleaning-document-client";
import {
  CLEANING_DOCUMENT_TEMPLATE_CODE,
  cleaningConfigForClient,
  normalizeCleaningDocumentConfig,
  normalizeCleaningEntryData,
  parseScopeSteps,
} from "@/lib/cleaning-document";
import { FinishedProductDocumentClient } from "@/components/journals/finished-product-document-client";
import { getJournalControls } from "@/lib/journal-controls.server";
import { pastDaysPolicy } from "@/lib/journal-controls";
import {
  FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE,
  normalizeFinishedProductDocumentConfig,
} from "@/lib/finished-product-document";
import { AcceptanceDocumentClient } from "@/components/journals/acceptance-document-client";
import { SanitationDayDocumentClient } from "@/components/journals/sanitation-day-document-client";
import { HealthDocumentClient } from "@/components/journals/health-document-client";
import { HygieneDocumentClient } from "@/components/journals/hygiene-document-client";
import { withAttendancePositions } from "@/lib/attendance-journal";
import { JournalOrderScansPanel } from "@/components/journals/journal-order-scans-panel";
import { supportsOrderScans } from "@/lib/journal-order-scans";
import { canManageOrderScans, listOrderScans } from "@/lib/journal-order-scans-db";
import { readControlPeriodicity } from "@/lib/control-periodicity";
import { isJournalAutomationEnabled } from "@/lib/journal-automation";
import { readBuildingJournalSettings, withBuildingJournalSettings, worksAtBuilding as worksAtDocumentPoint } from "@/lib/building-settings";
import { countForeignRows, documentReferencedUserIds, documentRowsPointId } from "@/lib/document-point-rows";
import {
  POINT_ROWS_CONFIG_CODES,
  pointForRows,
  syncPointDocumentRows,
  visiblePointStaffEntries,
} from "@/lib/point-document-rows-sync";
import { buildingTargets } from "@/lib/building-targets";
import { PointRowsNotice } from "@/components/journals/point-rows-notice";
import {
  getHygieneDemoTeamUsers,
  normalizeHealthEntryData,
  normalizeHygieneEntryData,
  toDateKey,
} from "@/lib/hygiene-document";
import {
  isAcceptanceDocumentTemplate,
  normalizeAcceptanceDocumentConfig,
} from "@/lib/acceptance-document";
import {
  PPE_ISSUANCE_TEMPLATE_CODE,
  normalizePpeIssuanceConfig,
} from "@/lib/ppe-issuance-document";
import { PpeIssuanceDocumentClient } from "@/components/journals/ppe-issuance-document-client";
import { isRegisterDocumentTemplate } from "@/lib/register-document";
import { ORG_NAME_FALLBACK } from "@/lib/journal-constants";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { buildingWhere, withBuildingLabel } from "@/lib/building-scope";
import { JournalHeaderEditProvider } from "@/components/journals/journal-header-edit";
import { readHeaderTitleOverride } from "@/lib/journal-header-title";
import { readHeaderOrgNameOverride, resolveOrgJournalName } from "@/lib/org-journal-name";
import { resolveJournalDisplayName } from "@/lib/org-custom-names";
import { hasCapability } from "@/lib/permission-presets";
import { isManagementRole } from "@/lib/user-roles";
import { canEditDishNames } from "@/lib/brakerage-qr-role";
import { isTrackedDocumentTemplate } from "@/lib/tracked-document";
import { resolveJournalCodeAlias } from "@/lib/source-journal-map";
import { SANITATION_DAY_TEMPLATE_CODE } from "@/lib/sanitation-day-document";
import { configRoomIds, loadDirectoryBuildings, scopeDirectoryBuildings } from "@/lib/room-directory";
import { isScanOnlyDocumentTemplate } from "@/lib/scan-journal-config";
import { getScanJournalPageCount } from "@/lib/scan-journal-pages";
import { TRAINING_PLAN_TEMPLATE_CODE } from "@/lib/training-plan-document";
import { TrainingPlanDocumentClient } from "@/components/journals/training-plan-document-client";
import {
  AUDIT_PLAN_DOCUMENT_TITLE,
  AUDIT_PLAN_TEMPLATE_CODE,
  normalizeAuditPlanConfig,
} from "@/lib/audit-plan-document";
import { AuditPlanDocumentClient } from "@/components/journals/audit-plan-document-client";
import {
  AUDIT_PROTOCOL_DOCUMENT_TITLE,
  AUDIT_PROTOCOL_TEMPLATE_CODE,
  normalizeAuditProtocolConfig,
  type AuditProtocolPlanSource,
} from "@/lib/audit-protocol-document";
import { AuditProtocolDocumentClient } from "@/components/journals/audit-protocol-document-client";
import {
  AUDIT_REPORT_TEMPLATE_CODE,
  normalizeAuditReportConfig,
  type AuditReportProtocolSource,
} from "@/lib/audit-report-document";
import { AuditReportDocumentClient } from "@/components/journals/audit-report-document-client";
import { DISINFECTANT_TEMPLATE_CODE } from "@/lib/disinfectant-document";
import { DisinfectantDocumentClient } from "@/components/journals/disinfectant-document-client";
import { BREAKDOWN_HISTORY_TEMPLATE_CODE } from "@/lib/breakdown-history-document";
import { BreakdownHistoryDocumentClient } from "@/components/journals/breakdown-history-document-client";
import { IntensiveCoolingDocumentClient } from "@/components/journals/intensive-cooling-document-client";
import { ACCIDENT_DOCUMENT_TEMPLATE_CODE } from "@/lib/accident-document";
import { AccidentDocumentClient } from "@/components/journals/accident-document-client";
import { UvLampRuntimeDocumentClient } from "@/components/journals/uv-lamp-runtime-document-client";
import {
  UV_LAMP_RUNTIME_TEMPLATE_CODE,
  buildUvRuntimeDocumentTitle,
  normalizeUvRuntimeDocumentConfig,
  toIsoDate,
} from "@/lib/uv-lamp-runtime-document";
import { MedBookDocumentClient } from "@/components/journals/med-book-document-client";
import {
  MED_BOOK_TEMPLATE_CODE,
  normalizeMedBookConfig,
  normalizeMedBookEntryData,
} from "@/lib/med-book-document";
import { FryerOilDocumentClient } from "@/components/journals/fryer-oil-document-client";
import {
  FRYER_OIL_TEMPLATE_CODE,
  normalizeFryerOilDocumentConfig,
  normalizeFryerOilEntryData,
} from "@/lib/fryer-oil-document";
import { syncFryerOilDocuments } from "@/lib/fryer-oil-equipment-sync";
import {
  INTENSIVE_COOLING_DEFAULT_DOCUMENT_NAME,
  INTENSIVE_COOLING_TEMPLATE_CODE,
} from "@/lib/intensive-cooling-document";
import { PerishableRejectionDocumentClient } from "@/components/journals/perishable-rejection-document-client";
import {
  PERISHABLE_REJECTION_TEMPLATE_CODE,
  normalizePerishableRejectionConfig,
} from "@/lib/perishable-rejection-document";
import { ProductWriteoffDocumentClient } from "@/components/journals/product-writeoff-document-client";
import {
  PRODUCT_WRITEOFF_TEMPLATE_CODE,
  normalizeProductWriteoffConfig,
} from "@/lib/product-writeoff-document";
import { GlassListDocumentClient } from "@/components/journals/glass-list-document-client";
import {
  GLASS_LIST_TEMPLATE_CODE,
  normalizeGlassListConfig,
} from "@/lib/glass-list-document";
import { GlassControlDocumentClient } from "@/components/journals/glass-control-document-client";
import {
  GLASS_CONTROL_TEMPLATE_CODE,
  normalizeGlassControlConfig,
  normalizeGlassControlEntryData,
} from "@/lib/glass-control-document";
import { StaffTrainingDocumentClient } from "@/components/journals/staff-training-document-client";
import {
  STAFF_TRAINING_TEMPLATE_CODE,
  normalizeStaffTrainingConfig,
} from "@/lib/staff-training-document";
import { EquipmentMaintenanceDocumentClient } from "@/components/journals/equipment-maintenance-document-client";
import {
  EQUIPMENT_MAINTENANCE_TEMPLATE_CODE,
  normalizeEquipmentMaintenanceConfig,
} from "@/lib/equipment-maintenance-document";
import { CleaningVentilationChecklistDocumentClient } from "@/components/journals/cleaning-ventilation-checklist-document-client";
import {
  CLEANING_VENTILATION_CHECKLIST_TEMPLATE_CODE,
  CLEANING_VENTILATION_CHECKLIST_TITLE,
  normalizeCleaningVentilationConfig,
  normalizeCleaningVentilationEntryData,
} from "@/lib/cleaning-ventilation-checklist-document";
import { SanitaryDayChecklistDocumentClient } from "@/components/journals/sanitary-day-checklist-document-client";
import {
  isSanitaryDayChecklistTemplate,
  normalizeSdcConfig,
  normalizeSdcEntryData,
} from "@/lib/sanitary-day-checklist-document";
import { EquipmentCalibrationDocumentClient } from "@/components/journals/equipment-calibration-document-client";
import {
  EQUIPMENT_CALIBRATION_TEMPLATE_CODE,
  normalizeEquipmentCalibrationConfig,
} from "@/lib/equipment-calibration-document";
import { TraceabilityDocumentClient } from "@/components/journals/traceability-document-client";
import {
  TRACEABILITY_DOCUMENT_TEMPLATE_CODE,
  normalizeTraceabilityDocumentConfig,
} from "@/lib/traceability-document";
import { MetalImpurityDocumentClient } from "@/components/journals/metal-impurity-document-client";
import {
  METAL_IMPURITY_TEMPLATE_CODE,
  normalizeMetalImpurityConfig,
} from "@/lib/metal-impurity-document";
import { EquipmentCleaningDocumentClient } from "@/components/journals/equipment-cleaning-document-client";
import {
  EQUIPMENT_CLEANING_TEMPLATE_CODE,
  normalizeEquipmentCleaningConfig,
  normalizeEquipmentCleaningRowData,
} from "@/lib/equipment-cleaning-document";
import { ComplaintDocumentClient } from "@/components/journals/complaint-document-client";
import { RegisterDocumentClient } from "@/components/journals/register-document-client";
import { isGenericRegisterJournal } from "@/lib/register-journals";
import { normalizeRegisterDocumentConfig, parseRegisterFields } from "@/lib/register-document";
import { COMPLAINT_REGISTER_TEMPLATE_CODE, normalizeComplaintConfig } from "@/lib/complaint-document";
import { isIntegrationCryptoConfigured } from "@/lib/integration-crypto";

import { orgTodayKey } from "@/lib/timezone";
import { TodayKeyProvider } from "@/lib/today-key-context";
import { readHygieneFormVersion } from "@/lib/hygiene-v2";
import { canSeeDocumentPoint, findPointMismatch } from "@/lib/document-point-access";
import { PointMismatchNotice } from "@/components/layout/point-mismatch-notice";
export const dynamic = "force-dynamic";

type TrackedFieldOption = {
  value: string;
  label: string;
};

type TrackedField = {
  key: string;
  label: string;
  type: string;
  options: TrackedFieldOption[];
};

/**
 * Публичная обёртка страницы документа.
 *
 * Внутренний `JournalDocumentBody` — это старый dispatcher на ~35
 * return-веток (по одной на шаблон журнала). Вместо того чтобы
 * оборачивать каждую ветку в крошки, оборачиваем dispatcher целиком:
 * крошки рендерятся ДО него, из отдельного лёгкого запроса.
 *
 * `chrome: "mini"` — Mini App (`/mini/documents/[id]`) вызывает эту
 * страницу как обычную async-функцию и передаёт этот флаг, чтобы НЕ
 * получить крошки дашборда: у него своя навигация (MiniTopBar + MiniNav).
 */
export default async function JournalDocumentPage(props: {
  params: Promise<{ code: string; docId: string }>;
  searchParams: Promise<{ page?: string }>;
  chrome?: "mini";
}) {
  if (props.chrome === "mini") {
    return (
      <JournalHeaderEditBoundary params={props.params}>
        <JournalDocumentBodyWithBase {...props} />
      </JournalHeaderEditBoundary>
    );
  }

  // Крошки и маркер печати переехали в layout.tsx: они обязаны быть ВНЕ
  // зоны горизонтальной прокрутки бланка, иначе уезжают вместе с ним.
  return (
    <JournalHeaderEditBoundary params={props.params}>
      <JournalDocumentBodyWithBase {...props} />
    </JournalHeaderEditBoundary>
  );
}

/**
 * Документ страницы: один запрос на рендер, общий для диспетчера и
 * отпечатка базы (`cache` — в пределах запроса).
 */
const loadPageDocument = cache((docId: string) =>
  db.journalDocument.findUnique({
    where: { id: docId },
    include: {
      template: true,
      building: { select: { name: true, address: true, journalName: true } },
      entries: {
        orderBy: [{ employeeId: "asc" }, { date: "asc" }],
      },
    },
  })
);

/**
 * Диспетчер и отпечаток того, что он показал (journal-stale-copy-guard).
 * Отпечаток снимается с того же прочитанного документа уже после
 * диспетчера: сохранения страницы сливаются с записями, пришедшими после
 * загрузки, а не стирают их (stale-copy-merge.ts).
 */
async function JournalDocumentBodyWithBase(props: {
  params: Promise<{ code: string; docId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const body = await JournalDocumentBody(props);
  const { docId } = await props.params;
  const document = await loadPageDocument(docId);
  if (!document) return body;
  // Бракераж и график генуборок сливает сервер сам (knownRowIds, отметки
  // задач) — отпечаток конфига им не нужен, а у бракеража он самый тяжёлый.
  const ownConfigMerge =
    isBrakerageJournalCode(document.template.code) || document.template.code === SANITATION_DAY_TEMPLATE_CODE;
  return (
    <>
      <JournalStaleCopyGuard
        documentId={document.id}
        // Лог отката автозаполнения (бывает в тысячи клеток) — только серверный.
        config={
          document.config === null || ownConfigMerge
            ? null
            : buildPageConfigDigest(carryAutoFillUndo({}, document.config))
        }
        entries={document.entries.length > 0 ? buildEntryDigests(document.entries) : {}}
      />
      {/* Перемонтирование клиента вместе с пересборкой базы — см. JournalStaleCopyBoundary. */}
      <JournalStaleCopyBoundary documentId={document.id}>{body}</JournalStaleCopyBoundary>
    </>
  );
}

/**
 * Правка шапки прямо в документе: название организации (во всех журналах
 * или только здесь), название документа и периодичность контроля.
 *
 * Один провайдер на все ~35 клиентов журналов — сами клиенты про правку
 * не знают, ячейки шапки читают контекст. Mini App зовёт эту страницу как
 * функцию и получает то же самое. Лёгкий отдельный запрос, чтобы не
 * трогать ветки диспетчера ниже.
 */
async function JournalHeaderEditBoundary({
  params,
  children,
}: {
  params: Promise<{ code: string; docId: string }>;
  children: ReactNode;
}) {
  const { docId } = await params;
  const session = await requireAuth();
  const organizationId = getActiveOrgId(session);
  const [document, organization] = await Promise.all([
    db.journalDocument.findUnique({
      where: { id: docId },
      select: {
        id: true,
        organizationId: true,
        status: true,
        config: true,
        dateFrom: true,
        dateTo: true,
        template: { select: { code: true, name: true } },
      },
    }),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, journalShortName: true, legalProfileJson: true },
    }),
  ]);
  if (!document || document.organizationId !== organizationId) return <>{children}</>;

  // Те же права, что у PATCH документа (управление журналами), и общее
  // название — у PATCH /api/settings/organization («Администратор»). Тот,
  // кто только смотрит (наблюдатель, контроль-группа, партнёр на просмотр),
  // ни шапку, ни строки не меняет (этап 3, AC17).
  const readOnlyViewer = isReadOnlyViewer(session.user);
  const canManageJournals =
    isManagementRole(session.user.role) && hasCapability(session.user, "journals.manage") && !readOnlyViewer;
  // «Добавить запись» и правка ячеек — с правом записи в журнал: то же, что
  // проверяют API записей документа (canWriteJournal).
  const canWriteEntries =
    !readOnlyViewer && (await canWriteJournal(aclActorFromSession(session), document.template.code));
  return (
    <JournalHeaderEditProvider
      value={{
        documentId: document.id,
        templateCode: document.template.code,
        titlePresentation: {
          sourceNames: [document.template.name],
          dateFrom: document.dateFrom.toISOString().slice(0, 10),
          dateTo: document.dateTo.toISOString().slice(0, 10),
        },
        canEditDocument: canManageJournals && document.status !== "closed",
        canManageJournals,
        canWriteEntries,
        canEditOrganization: canAdministerOrganization(session.user),
        organizationJournalName: resolveOrgJournalName(organization),
        organizationDefaultName: resolveOrgJournalName({
          ...(organization ?? {}),
          journalShortName: null,
        }),
        documentOrgName: readHeaderOrgNameOverride(document.config),
        headerTitle: readHeaderTitleOverride(document.config),
        controlPeriodicity: readControlPeriodicity(document.config, document.template.code),
      }}
    >
      {children}
    </JournalHeaderEditProvider>
  );
}

async function JournalDocumentBody({
  params,
  searchParams,
}: {
  params: Promise<{ code: string; docId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { code, docId } = await params;
  const resolvedCode = resolveJournalCodeAlias(code);
  const query = await searchParams;
  const session = await requireAuth();
  const tPage = await getTranslations("journalUi.documentPage");
  const tJournals = await getTranslations("journals");
  const tNames = await getTranslations("journals.names");
  const tFryer = await getTranslations("fryerOil");

  // Документ точки, собранный до разделения по точкам, — без оборудования и
  // помещений других точек (2026-10-30), без «Пересоздать документы».
  if ((POINT_ROWS_CONFIG_CODES as readonly string[]).includes(resolvedCode)) {
    await syncPointDocumentRows(getActiveOrgId(session), { documentId: docId }).catch((error) =>
      console.warn("[point-document-rows]", error),
    );
  }

  const [document, organization, employees, allEquipment, tasksFlowIntegration] =
    await Promise.all([
      loadPageDocument(docId),
      db.organization.findUnique({
        where: { id: getActiveOrgId(session) },
        select: {
          name: true,
          journalShortName: true,
          legalProfileJson: true,
          isDemo: true,
          timezone: true,
          disabledJournalCodes: true,
          experimentalUiV2: true,
          journalAutomationJson: true,
          autoJournalCodes: true,
        },
      }),
      // Ростер документа: живые сотрудники этой организации без ROOT.
      db.user.findMany({
        where: {
          organizationId: getActiveOrgId(session),
          ...ORG_ROSTER_WHERE,
        },
        // «Роль» — чтобы подстановки по умолчанию в окнах строк обходили
        // наблюдателя и контроль-группу (2026-12-18).
        select: { id: true, name: true, role: true, canEditBrakerageDishes: true, email: true, permissionPreset: true, positionTitle: true, buildingIds: true, jobPosition: { select: { name: true, categoryKey: true } } },
        orderBy: [{ role: "asc" }, { name: "asc" }],
      }),
      db.equipment.findMany({
        where: {
          area: {
            organizationId: getActiveOrgId(session),
          },
        },
        select: { id: true, name: true, area: { select: { buildingId: true } } },
        orderBy: { name: "asc" },
      }),
      // Lightweight integration check — only exposed to journals that
      // actually integrate with TasksFlow (cleaning today; we'll widen
      // it as more journals get hooks). The cleaning client uses this
      // to decide whether to auto-poll for completions and whether to
      // render the «Sync from TasksFlow» button.
      db.tasksFlowIntegration.findUnique({
        where: { organizationId: getActiveOrgId(session) },
        select: { enabled: true },
      }),
    ]);
  const hasTasksFlowIntegration = Boolean(
    tasksFlowIntegration?.enabled && isIntegrationCryptoConfigured()
  );

  // Должность на экране — из справочника должностей (jobPosition.name), как
  // это делает загрузчик PDF: иначе гигиена и журнал здоровья откатывались
  // на лейбл роли («Повар» вместо «Уборщица»).
  function withDirectoryTitle<
    T extends {
      positionTitle?: string | null;
      jobPosition?: { name?: string | null } | null;
    },
  >(employee: T): T {
    const directoryTitle = employee.jobPosition?.name?.trim();
    return directoryTitle
      ? { ...employee, positionTitle: directoryTitle }
      : employee;
  }

  // Должности демо-команды подставляются только в демо-организации: раньше
  // сотруднику реальной организации, чьи ФИО совпали с демо-ростером,
  // молча меняли должность.
  const demoEmployees =
    organization?.isDemo === true ? getHygieneDemoTeamUsers(employees) : [];
  const rosterEmployees = employees.map((employee) => {
    const demo = demoEmployees.find((item) => item.id === employee.id);
    return demo || withDirectoryTitle(employee);
  });

  // Чужой документ, документ чужой точки (2026-11-01) и журнал без доступа
  // (2026-12-16) — «не найден»; правило — в journalDocumentVisible.
  if (
    !document ||
    !(await journalDocumentVisible({
      document,
      activeOrgId: getActiveOrgId(session),
      resolvedCode,
      canSeePoint: (buildingId) => canSeeDocumentPoint(session, buildingId),
      canRead: (templateCode) => hasJournalAccess(aclActorFromSession(session), templateCode),
    }))
  ) {
    notFound();
  }

  // В шапке выбрана другая точка — вместо документа ошибка и переход (2026-11-09).
  const mismatch = await findPointMismatch(session, document.buildingId);
  if (mismatch) {
    return <PointMismatchNotice kind="document" mismatch={mismatch} listHref={`/journals/${resolvedCode}`} />;
  }

  // Оборудование документа точки — цеха этой точки и общие (без точки).
  const equipment = allEquipment
    .filter((item) => !document.buildingId || !item.area.buildingId || item.area.buildingId === document.buildingId)
    .map(({ id, name }) => ({ id, name }));

  // Кого добавлять в строки гигиены и здоровья — сотрудники точки документа
  // (2026-10-29); люди без точек работают везде. Уже добавленные строки
  // показываются из полного ростера.
  const rowsPointId = await documentRowsPointId(getActiveOrgId(session), document.buildingId);
  const pointEmployeeIds = new Set(employees.filter((user) => worksAtDocumentPoint(user, rowsPointId)).map((user) => user.id));
  const addableEmployees = rosterEmployees.filter((user) => pointEmployeeIds.has(user.id));
  // Списки выбора людей во всех журналах документа точки — её сотрудники и
  // те, на кого документ уже ссылается (2026-10-31: «ответственный» и другие
  // поля предлагали людей всех точек). Без точки — весь ростер.
  const referencedEmployeeIds = rowsPointId
    ? documentReferencedUserIds(
        employees,
        [document.config, document.responsibleUserId, ...document.entries.map((entry) => entry.data)],
        document.entries.map((entry) => entry.employeeId),
      )
    : new Set<string>();
  // Тот, кто открыл документ, остаётся в списке: от него журналы пишут
  // строку по умолчанию (`useRosterViewerId`).
  const enrichedEmployees = rowsPointId
    ? rosterEmployees.filter(
        (user) => pointEmployeeIds.has(user.id) || referencedEmployeeIds.has(user.id) || user.id === session.user.id,
      )
    : rosterEmployees;

  // Уволенные / архивные сотрудники, на которых ссылаются записи этого
  // документа. Ростер выше берёт только активных (ORG_ROSTER_WHERE), и
  // после увольнения строка задним числом пропадала из журнала и печати.
  // Эти люди нужны ТОЛЬКО для отображения — в списки выбора новых
  // ответственных (`enrichedEmployees`) они не попадают.
  const rosterIds = new Set(employees.map((user) => user.id));
  const inactiveReferencedIds = [
    ...new Set(document.entries.map((entry) => entry.employeeId)),
  ].filter((id) => id && !rosterIds.has(id));
  const inactiveEmployees =
    inactiveReferencedIds.length > 0
      ? await db.user.findMany({
          where: {
            id: { in: inactiveReferencedIds },
            organizationId: getActiveOrgId(session),
          },
          select: {
            id: true,
            name: true,
            role: true,
            email: true,
            positionTitle: true,
            buildingIds: true,
            jobPosition: { select: { name: true, categoryKey: true } },
          },
        })
      : [];
  // Гигиена и здоровье в активном документе точки — строки только её
  // сотрудников, сотрудников без точек и тех, кого здесь отметил человек
  // (2026-10-30). Записи не удаляются — строки других точек лишь не видны.
  const staffRowsTargets =
    document.template.code === "hygiene" || document.template.code === "health_check"
      ? await buildingTargets(getActiveOrgId(session))
      : [];
  const staffRowsPointId = pointForRows(document, staffRowsTargets);
  const staffEntries = staffRowsPointId
    ? visiblePointStaffEntries(
        document.entries,
        staffRowsPointId,
        new Map([...employees, ...inactiveEmployees].map((user) => [user.id, user.buildingIds ?? []])),
        new Set(staffRowsTargets.filter((id): id is string => Boolean(id))),
      )
    : document.entries;
  // «Журналы по явкам iiko»: должность строки — должности явок периода
  // (обе, если сотрудник открывал смены на двух), иначе карточка.
  const staffJournalEmployees = withAttendancePositions(enrichedEmployees, staffEntries);
  const staffJournalInactive = withAttendancePositions(inactiveEmployees, staffEntries);
  /** Ростер + уволенные: только для рендера ФИО и должностей. */
  const displayEmployees = [
    ...rosterEmployees,
    ...inactiveEmployees.map(withDirectoryTitle),
  ];

  // Точки: в шапке бланка под организацией — точка с адресом.
  // Название — сокращённое для журналов (своё у документа → общее →
  // ЕГРЮЛ → полное), см. src/lib/org-journal-name.ts.
  const organizationName = withBuildingLabel(
    resolveOrgJournalName(organization, document.config),
    document.building,
  );

  // Org-level toggle. If the journal was disabled in /settings/journals,
  // surface the soft disabled screen instead of silently rendering the
  // editor — otherwise a stale deep-link would keep working after the
  // manager deliberately turned the journal off.
  const disabledJournalCodes = Array.isArray(organization?.disabledJournalCodes)
    ? (organization?.disabledJournalCodes as string[])
    : [];
  if (disabledJournalCodes.includes(resolvedCode)) {
    // Название — как его видят люди организации (своё или официальное).
    const disabledJournalName = await resolveJournalDisplayName(
      getActiveOrgId(session),
      document.template.code,
      document.template.name
    );
    return (
      <div className="mx-auto max-w-[640px] space-y-6 rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-16 text-center">
        <div className="text-[20px] font-semibold text-[#0b1024]">
          {tPage("disabledTitle")}
        </div>
        <p className="text-[14px] leading-[1.6] text-[#6f7282]">
          {tPage("disabledDescription", { name: disabledJournalName })}
        </p>
        <Link
          href="/settings/journals"
          className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0]"
        >
          {tPage("openJournalSettings")}
        </Link>
      </div>
    );
  }

  // «Периодичность контроля» — общий для всех 13 обязательных журналов текст
  // второй строки бумажной шапки. Читается из config документа, back-compat
  // fallback — дефолт шаблона (см. src/lib/control-periodicity.ts).
  const controlPeriodicity = readControlPeriodicity(
    document.config,
    document.template.code
  );

  // «Изменения день в день»: документ ведёт автоматика ⇒ прошлые дни
  // закрыты на редактирование. Сегодняшний день считаем на СЕРВЕРЕ —
  // в рендере клиента `new Date()` запрещён (react-hooks/purity).
  // У точки со своей автоматикой (слитая организация) — её настройки.
  const automationLocked =
    document.autoFill === true &&
    isJournalAutomationEnabled(
      withBuildingJournalSettings(organization, await readBuildingJournalSettings(db, document.buildingId)),
      document.template.code,
    );
  // Дата считается в зоне организации, а не в UTC процесса: иначе до
  // 03:00 МСК «сегодня» на сервере — вчерашний день (см. orgTodayKey).
  const todayKey = orgTodayKey(organization?.timezone);
  // Спецрежим «Правка прошлых дней» (2026-11-25): сетки открывают прошлые
  // дни в окне по тому же правилу, что сервер (`pastDayOpen`).
  const pastDays = pastDaysPolicy(await getJournalControls(getActiveOrgId(session)));

  // Приказы к журналу (гигиена, БЖГП) — блок под документом: один набор на
  // журнал организации, печатается после страниц журнала.
  const orderScans = supportsOrderScans(document.template.code)
    ? await listOrderScans(getActiveOrgId(session), document.template.code)
    : [];
  const orderScansPanel = supportsOrderScans(document.template.code) ? (
    <JournalOrderScansPanel
      journalCode={document.template.code}
      initialScans={orderScans}
      canManage={canManageOrderScans(session.user)}
    />
  ) : null;

  if (document.template.code === "hygiene") {
    return (
      <>
        <HygieneDocumentClient
          hygieneFormVersion={readHygieneFormVersion(document.config)}
          documentId={document.id}
          controlPeriodicity={controlPeriodicity}
          routeCode={code}
          title={document.title}
          organizationName={organizationName}
          dateFrom={toDateKey(document.dateFrom)}
          dateTo={toDateKey(document.dateTo)}
          responsibleTitle={document.responsibleTitle}
          responsibleUserId={document.responsibleUserId}
          responsibleName={null}
          status={document.status}
          autoFill={document.autoFill}
          employees={staffJournalEmployees}
          addableEmployees={addableEmployees}
          inactiveEmployees={staffJournalInactive}
          initialEntries={staffEntries.map((entry) => ({
            employeeId: entry.employeeId,
            date: toDateKey(entry.date),
            data: normalizeHygieneEntryData(entry.data),
          }))}
          useV2={organization?.experimentalUiV2 ?? true}
          pastDaysLocked={automationLocked}
          pastDays={pastDays}
          todayKey={todayKey}
          pointId={rowsPointId}
          viewer={{
            id: session.user.id,
            role: session.user.role,
            isRoot: session.user.isRoot === true,
          }}
        />
        {orderScansPanel}
      </>
    );
  }

  if (document.template.code === "health_check") {
    return (
      <HealthDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        autoFill={document.autoFill}
        employees={staffJournalEmployees}
        addableEmployees={addableEmployees}
        inactiveEmployees={staffJournalInactive}
        printEmptyRows={
          document.config &&
          typeof document.config === "object" &&
          !Array.isArray(document.config) &&
          typeof (document.config as { printEmptyRows?: unknown }).printEmptyRows === "number"
            ? Math.max(0, (document.config as { printEmptyRows: number }).printEmptyRows)
            : 0
        }
        initialEntries={staffEntries.map((entry) => ({
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: normalizeHealthEntryData(entry.data),
        }))}
        useV2={organization?.experimentalUiV2 ?? true}
        // «Сегодня» и права — с сервера, как у гигиены: без них журнал
        // здоровья нельзя было заполнить вообще.
        todayKey={todayKey}
        pastDaysLocked={automationLocked}
          pastDays={pastDays}
        pointId={rowsPointId}
        viewer={{
          id: session.user.id,
          role: session.user.role,
          isRoot: session.user.isRoot === true,
        }}
      />
    );
  }

  if (isScanOnlyDocumentTemplate(document.template.code)) {
    const pageCount = await getScanJournalPageCount(resolvedCode);
    if (pageCount === 0) {
      notFound();
    }

    const requestedPage = Number(query.page || "1");
    const currentPage = Number.isFinite(requestedPage) ? Math.max(1, requestedPage) : 1;
    const safePage = Math.min(currentPage, pageCount);

    return (
      <DomainMessagesBoundary namespaces={["journalScan"]}>
      <ScanJournalDocumentClient
        templateCode={resolvedCode}
        templateName={document.title || document.template.name}
        documentId={document.id}
        pageCount={pageCount}
        currentPage={safePage}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === EQUIPMENT_CLEANING_TEMPLATE_CODE) {
    return (
      <EquipmentCleaningDocumentClient
        documentId={document.id}
        routeCode={code}
        title={document.title}
        templateCode={resolvedCode}
        organizationName={organizationName}
        status={document.status as "active" | "closed"}
        dateFrom={toDateKey(document.dateFrom)}
        config={normalizeEquipmentCleaningConfig(document.config)}
        users={enrichedEmployees}
        equipmentOptions={equipment.map((item) => item.name)}
        equipmentDirectory={equipment}
        initialRows={document.entries.map((entry) => ({
          id: entry.id,
          data: normalizeEquipmentCleaningRowData(entry.data),
        }))}
        autoFill={document.autoFill}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === MED_BOOK_TEMPLATE_CODE) {
    const medConfig = normalizeMedBookConfig(document.config);

    const rowMap = new Map<
      string,
      { id: string; employeeId: string; data: ReturnType<typeof normalizeMedBookEntryData> }
    >();
    for (const entry of document.entries) {
      rowMap.set(entry.employeeId, {
        id: entry.id,
        employeeId: entry.employeeId,
        data: normalizeMedBookEntryData(entry.data),
      });
    }

    const medRows = Array.from(rowMap.values()).map((entry) => {
      // Ищем в displayEmployees: у уволенного сотрудника вместо ФИО
      // в журнале появлялось слово «Сотрудник».
      const emp = displayEmployees.find((e) => e.id === entry.employeeId);
      return {
        id: entry.id,
        employeeId: entry.employeeId,
        name: emp?.name || tJournals("employee"),
        data: entry.data,
      };
    });

    return (
      <MedBookDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        templateCode={code}
        organizationName={organizationName}
        status={document.status}
        config={medConfig}
        employees={enrichedEmployees}
        initialRows={medRows}
        documentDateKey={toDateKey(document.dateFrom)}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === PERISHABLE_REJECTION_TEMPLATE_CODE) {
    return (
      <PerishableRejectionDocumentClient
        documentId={document.id}
        currentUserId={session.user.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        initialConfig={normalizePerishableRejectionConfig(document.config)}
        users={enrichedEmployees}
        responsibleUserId={document.responsibleUserId}
        pastDays={pastDays}
        serverTodayKey={todayKey}
        canManagePastSignatures={canManageWorkspace(session.user)}
      />
    );
  }

  if (document.template.code === PRODUCT_WRITEOFF_TEMPLATE_CODE) {
    return (
      <ProductWriteoffDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        // Должности членов комиссии — из карточек (как в PDF): сохранённые
        // копии могли быть лейблом роли или «Управляющий» по умолчанию.
        initialConfig={normalizeProductWriteoffConfig(
          normalizeJournalStaffBoundConfig(
            PRODUCT_WRITEOFF_TEMPLATE_CODE,
            document.config,
            displayEmployees
          )
        )}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === GLASS_LIST_TEMPLATE_CODE) {
    return (
      <GlassListDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        initialConfig={normalizeGlassListConfig(document.config)}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === GLASS_CONTROL_TEMPLATE_CODE) {
    return (
      <GlassControlDocumentClient
        documentId={document.id}
        routeCode={code}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        autoFill={document.autoFill}
        users={enrichedEmployees}
        config={normalizeGlassControlConfig(document.config)}
        initialEntries={document.entries.map((entry) => ({
          id: entry.id,
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: normalizeGlassControlEntryData(entry.data),
        }))}
        itemSuggestions={equipment.map((item) => item.name)}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === STAFF_TRAINING_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalStaffTraining", "personnelMaintenancePdf", "journalScan", "common", "journalControls", "journalWidgets", "journals"]}>
      <StaffTrainingDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        // Должности обучаемых — из карточек, как печатает PDF.
        {...captureStaffTrainingSource(
          document.config,
          (source) => normalizeStaffTrainingConfig(
            normalizeJournalStaffBoundConfig(
              STAFF_TRAINING_TEMPLATE_CODE,
              source,
              displayEmployees
            )
          ),
          (source) => auditProtocolConfigSourceIdentity([source, displayEmployees])
        )}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === EQUIPMENT_MAINTENANCE_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalEquipmentMaintenance", "personnelMaintenancePdf", "journalScan", "common", "journalControls", "journalWidgets", "journals"]}>
      <EquipmentMaintenanceDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        {...captureMaintenanceSource(document.config, normalizeEquipmentMaintenanceConfig)}
        users={enrichedEmployees}
        equipmentDirectory={equipment}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === EQUIPMENT_CALIBRATION_TEMPLATE_CODE) {
    return (
      <EquipmentCalibrationDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        initialConfig={normalizeEquipmentCalibrationConfig(document.config)}
        users={enrichedEmployees}
        equipmentDirectory={equipment}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === TRACEABILITY_DOCUMENT_TEMPLATE_CODE) {
    return (
      <TraceabilityDocumentClient
        documentId={document.id}
        title={document.title}
        routeCode={code}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        initialConfig={normalizeTraceabilityDocumentConfig(document.config)}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === COMPLAINT_REGISTER_TEMPLATE_CODE) {
    return (
      <ComplaintDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        status={document.status}
        initialConfig={normalizeComplaintConfig(document.config)}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (isGenericRegisterJournal(document.template.code)) {
    return (
      <RegisterDocumentClient
        documentId={document.id}
        templateCode={document.template.code}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        status={document.status}
        initialConfig={normalizeRegisterDocumentConfig(
          document.config,
          parseRegisterFields(document.template.fields)
        )}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE) {
    // Документ точки, собранный до разделения по точкам: оборудование других точек.
    const coldConfig = normalizeColdEquipmentDocumentConfig(document.config);
    const foreignEquipment = rowsPointId
      ? countForeignRows(
          coldConfig.equipment.map((item) => item.sourceEquipmentId),
          new Set(equipment.map((item) => item.id)),
          new Set(allEquipment.map((item) => item.id)),
        )
      : 0;
    const coldSensorStatus = await getColdSensorAutoFillStatus(getActiveOrgId(session), {
      buildingId: rowsPointId,
      pointScope: session.user.pointScope,
    });
    const canToggleSensor =
      canManageWorkspace(session.user) &&
      !isPointScoped(session.user) &&
      !isControlGroupMember(session.user);
    return (
      // «Сегодня» — из пояса организации, а не из часов устройства:
      // иначе сервер отвергал заполнение с «только сегодняшний день».
      <TodayKeyProvider value={todayKey}>
      <PointRowsNotice kind="equipment" count={foreignEquipment} />
      <ColdEquipmentDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        autoFill={document.autoFill}
        sensorAutoFill={{
          enabled: coldSensorStatus.enabled,
          canToggle: canToggleSensor,
          connectedEquipmentIds: coldSensorStatus.connectedDevices.map((d) => d.equipmentId),
          connectedDeviceNames: coldSensorStatus.connectedDevices.map((d) => d.name),
        }}
        employees={enrichedEmployees}
        config={coldConfig}
        initialEntries={document.entries.map((entry) => ({
          id: entry.id,
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: normalizeColdEquipmentEntryData(entry.data),
        }))}
        useV2={organization?.experimentalUiV2 ?? true}
        pastDays={pastDays}
        viewer={{
          id: session.user.id,
          role: session.user.role,
          isRoot: session.user.isRoot === true,
        }}
      />
      </TodayKeyProvider>
    );
  }

  if (document.template.code === SANITATION_DAY_TEMPLATE_CODE) {
    // 2026-09-04: единый справочник помещений — строки графика связаны с
    // Room; карточка помещения открывается прямо из журнала. У документа
    // точки в выборе — только её помещения (2026-10-31).
    const directoryBuildings = scopeDirectoryBuildings(
      await loadDirectoryBuildings(getActiveOrgId(session)),
      rowsPointId,
      configRoomIds(document.config, "rows"),
    );
    return (
      <SanitationDayDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        users={enrichedEmployees}
        buildings={directoryBuildings}
        config={document.config}
        useV2={organization?.experimentalUiV2 ?? true}
        tasksflowEnabled={hasTasksFlowIntegration}
      />
    );
  }

  if (document.template.code === DISINFECTANT_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalDisinfectant", "sanitationPestPdf", "journalScan"]}>
      <DisinfectantDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        users={enrichedEmployees}
        config={document.config}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === TRAINING_PLAN_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalTrainingPlan", "personnelMaintenancePdf", "journalScan"]}>
      <TrainingPlanDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        users={enrichedEmployees}
        config={document.config}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === AUDIT_PLAN_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalAuditPlan", "auditTraceabilityPdf", "journalScan"]}>
      <AuditPlanDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        users={enrichedEmployees}
        {...auditPlanConfigWithDisplay(document.config, (raw) => normalizeAuditPlanConfig(raw, {
          organizationName: organization?.name || ORG_NAME_FALLBACK,
          users: enrichedEmployees,
        }), auditPlanOrganizationFallback(organization))}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === AUDIT_PROTOCOL_TEMPLATE_CODE) {
    // Планы аудитов организации — источник для «Заполнить из плана».
    // Связь односторонняя: требования копируются, протокол потом живёт
    // сам по себе (см. fillAuditProtocolFromPlan).
    const planDocuments = await db.journalDocument.findMany({
      where: {
        organizationId: getActiveOrgId(session),
        template: { code: AUDIT_PLAN_TEMPLATE_CODE },
        // Планы этой точки и общие — не других точек (2026-11-01).
        ...buildingWhere(rowsPointId),
      },
      select: { id: true, title: true, config: true, dateFrom: true },
      orderBy: { dateFrom: "desc" },
      take: 30,
    });
    const planSources: AuditProtocolPlanSource[] = planDocuments.map((plan) => {
      const planConfig = normalizeAuditPlanConfig(plan.config, {
        organizationName: organization?.name || ORG_NAME_FALLBACK,
        users: enrichedEmployees,
      });
      return {
        documentId: plan.id,
        ...captureAuditProtocolTitle(plan.title, () => AUDIT_PLAN_DOCUMENT_TITLE),
        sections: planConfig.sections.map((section) => ({
          id: section.id,
          title: section.title,
        })),
        rows: planConfig.rows.map((row) => ({
          id: row.id,
          sectionId: row.sectionId,
          text: row.text,
        })),
      };
    });

    return (
      <DomainMessagesBoundary namespaces={["journalAuditProtocol", "journalScan", "auditTraceabilityPdf", "common", "journalControls", "journalWidgets", "journals"]}>
      <AuditProtocolDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        {...captureAuditProtocolConfig(document.config, normalizeAuditProtocolConfig, auditProtocolConfigSourceIdentity)}
        planSources={planSources}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === AUDIT_REPORT_TEMPLATE_CODE) {
    // Протоколы аудита организации — источник для «Перенести
    // несоответствия». В список попадают только строки с «Нет».
    const protocolDocuments = await db.journalDocument.findMany({
      where: {
        organizationId: getActiveOrgId(session),
        template: { code: AUDIT_PROTOCOL_TEMPLATE_CODE },
        // Протоколы этой точки и общие — не других точек (2026-11-01).
        ...buildingWhere(rowsPointId),
      },
      select: { id: true, title: true, config: true, dateFrom: true },
      orderBy: { dateFrom: "desc" },
      take: 30,
    });
    const protocolSources: AuditReportProtocolSource[] = protocolDocuments.map(
      (protocol) => {
        const protocolConfig = normalizeAuditProtocolConfig(protocol.config);
        return {
          documentId: protocol.id,
          ...captureAuditReportTitle(protocol.title, () => AUDIT_PROTOCOL_DOCUMENT_TITLE),
          rows: protocolConfig.rows
            .filter((row) => row.result === "no")
            .map((row) => ({ id: row.id, text: row.text, note: row.note })),
        };
      }
    );

    return (
      <DomainMessagesBoundary namespaces={["journalAuditReport", "journalScan", "auditTraceabilityPdf", "common", "journalControls", "journalWidgets", "journals"]}>
      <AuditReportDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        config={normalizeAuditReportConfig(document.config)}
        protocolSources={protocolSources}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === METAL_IMPURITY_TEMPLATE_CODE) {
    return (
      <MetalImpurityDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        status={document.status}
        config={normalizeMetalImpurityConfig(document.config)}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === BREAKDOWN_HISTORY_TEMPLATE_CODE) {
    return (
      <BreakdownHistoryDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        config={document.config}
        equipmentDirectory={equipment}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === ACCIDENT_DOCUMENT_TEMPLATE_CODE) {
    return (
      <AccidentDocumentClient
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        config={document.config}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === INTENSIVE_COOLING_TEMPLATE_CODE) {
    return (
      <IntensiveCoolingDocumentClient
        routeCode={code}
        documentId={document.id}
        title={document.title || INTENSIVE_COOLING_DEFAULT_DOCUMENT_NAME}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        status={document.status}
        config={document.config}
        users={enrichedEmployees}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (isAcceptanceDocumentTemplate(document.template.code)) {
    const summarySource = captureAcceptanceSummarySource(document.config);
    const { config: acceptanceConfig, sourceIdentity: acceptanceSourceIdentity } = captureAcceptanceSource(
      document.config,
      (source) => normalizeAcceptanceDocumentConfig(source, enrichedEmployees),
      (source) => auditProtocolConfigSourceIdentity([source, enrichedEmployees, summarySource])
    );
    const generatedSummaries = bindAcceptanceSummarySource(summarySource, acceptanceConfig);
    // Загрузка ВСД из Меркурия — тому, кто пишет в журнал, в обоих журналах
    // приёмки (спека mercury-journal-load-2026-12-04); гашение и «Из iiko»
    // (журнал продукции) — руководству.
    const acceptanceCanWrite =
      !isControlGroupMember(session.user) &&
      (await canWriteJournal(aclActorFromSession(session), document.template.code));
    const acceptanceSources = await loadAcceptanceSources({
      organizationId: getActiveOrgId(session),
      buildingId: document.buildingId,
      templateCode: document.template.code,
      canWrite: acceptanceCanWrite,
      canManage: acceptanceCanWrite && canManageWorkspace(session.user),
    }).catch(() => null);
    return (
      <DomainMessagesBoundary namespaces={["journalAcceptance", "foodControlPdf", "common", "journalControls", "journalWidgets", "journals"]}>
      <AcceptanceDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        routeCode={code}
        title={document.title}
        organizationName={organizationName}
        organizationFallbackSuffix={captureAcceptanceOrganizationFallbackSuffix(organizationName, organization, document.config)}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        status={document.status}
        users={enrichedEmployees}
        config={acceptanceConfig}
        sourceIdentity={acceptanceSourceIdentity}
        generatedSummaries={generatedSummaries}
        sources={acceptanceSources}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (document.template.code === PPE_ISSUANCE_TEMPLATE_CODE) {
    return (
      <DomainMessagesBoundary namespaces={["journalPpe", "personnelMaintenancePdf", "journalScan", "common", "journalControls", "journalWidgets", "journals"]}>
      <PpeIssuanceDocumentClient
        documentId={document.id}
        {...capturePpeTitle(document.title, tNames("ppe_issuance"))}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        status={document.status}
        users={enrichedEmployees}
        {...capturePpeSource(document.config, value => normalizePpeIssuanceConfig(value, enrichedEmployees), auditProtocolConfigSourceIdentity)}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </DomainMessagesBoundary>
    );
  }

  if (
    isTrackedDocumentTemplate(document.template.code) &&
    !isRegisterDocumentTemplate(document.template.code)
  ) {
    if (document.template.code === FRYER_OIL_TEMPLATE_CODE) {
      let fryerConfig = normalizeFryerOilDocumentConfig(document.config);
      // Фритюрницы из «Оборудования» появляются в списке сами (2026-10-17):
      // документ, созданный кроном или до связи, догоняет справочник при открытии.
      if (document.status === "active") {
        const changed = await syncFryerOilDocuments(getActiveOrgId(session), {
          documentIds: [document.id],
        }).catch(() => [] as string[]);
        if (changed.length > 0) {
          const fresh = await db.journalDocument.findUnique({
            where: { id: document.id },
            select: { config: true },
          });
          fryerConfig = normalizeFryerOilDocumentConfig(fresh?.config);
        }
      }
      return (
        // «Сегодня» — из пояса организации (см. TodayKeyProvider).
        <TodayKeyProvider value={todayKey}>
        <FryerOilDocumentClient
          documentId={document.id}
          currentUserId={session.user.id}
          controlPeriodicity={controlPeriodicity}
          title={document.title || tFryer("pageTitle")}
          organizationName={organizationName}
          status={document.status}
          dateFrom={toIsoDate(document.dateFrom)}
          dateTo={toIsoDate(document.dateTo)}
          config={fryerConfig}
          users={enrichedEmployees}
          initialEntries={document.entries.map((entry) => ({
            id: entry.id,
            date: toIsoDate(entry.date),
            data: normalizeFryerOilEntryData(entry.data),
          }))}
          routeCode={code}
          useV2={organization?.experimentalUiV2 ?? true}
        />
        </TodayKeyProvider>
      );
    }

    if (document.template.code === UV_LAMP_RUNTIME_TEMPLATE_CODE) {
      const uvConfig = normalizeUvRuntimeDocumentConfig(document.config);
      return (
        <UvLampRuntimeDocumentClient
          key={`${document.id}:${document.updatedAt.toISOString()}:${document.entries.length}:${document.status}:${document.dateFrom.toISOString()}:${document.dateTo.toISOString()}`}
          documentId={document.id}
          controlPeriodicity={controlPeriodicity}
          routeCode={code}
          title={buildUvRuntimeDocumentTitle(uvConfig)}
          organizationName={organizationName}
          status={document.status}
          dateFrom={toIsoDate(document.dateFrom)}
          dateTo={toIsoDate(document.dateTo)}
          responsibleTitle={document.responsibleTitle}
          responsibleUserId={document.responsibleUserId}
          users={enrichedEmployees}
          config={uvConfig}
          initialEntries={document.entries.map((entry) => ({
            id: entry.id,
            employeeId: entry.employeeId,
            date: toIsoDate(entry.date),
            data: ((entry.data as Record<string, unknown>) || {}) as Record<string, unknown>,
          }))}
          useV2={organization?.experimentalUiV2 ?? true}
        />
      );
    }

    if (document.template.code === CLEANING_VENTILATION_CHECKLIST_TEMPLATE_CODE) {
      return (
        <CleaningVentilationChecklistDocumentClient
          documentId={document.id}
          controlPeriodicity={controlPeriodicity}
          title={document.title || CLEANING_VENTILATION_CHECKLIST_TITLE}
          organizationName={organizationName}
          status={document.status}
          dateFrom={toIsoDate(document.dateFrom)}
          users={enrichedEmployees}
          config={normalizeCleaningVentilationConfig(document.config, enrichedEmployees)}
          initialEntries={document.entries.map((entry) => ({
            id: entry.id,
            date: toIsoDate(entry.date),
            data: normalizeCleaningVentilationEntryData(entry.data),
          }))}
          routeCode={code}
          useV2={organization?.experimentalUiV2 ?? true}
        />
      );
    }

    if (isSanitaryDayChecklistTemplate(document.template.code)) {
      return (
        <SanitaryDayChecklistDocumentClient
          documentId={document.id}
          title={document.title || tPage("checklistTitle")}
          organizationName={organizationName}
          status={document.status}
          dateFrom={toIsoDate(document.dateFrom)}
          users={enrichedEmployees}
          responsibleUserId={document.responsibleUserId}
          config={normalizeSdcConfig(document.config)}
          initialEntries={document.entries.map((entry) => ({
            id: entry.id,
            date: toIsoDate(entry.date),
            data: normalizeSdcEntryData(entry.data),
          }))}
          routeCode={code}
          useV2={organization?.experimentalUiV2 ?? true}
        />
      );
    }

    const fields = Array.isArray(document.template.fields)
      ? (document.template.fields as Array<Record<string, unknown>>)
          .map((field): TrackedField | null => {
            const key = typeof field.key === "string" ? field.key : "";
            if (!key) return null;

            const type = typeof field.type === "string" ? field.type : "text";
            const options =
              type === "employee"
                ? enrichedEmployees.map((employee) => ({
                    value: employee.name,
                    label: employee.name,
                  }))
                : type === "equipment"
                  ? equipment.map((item) => ({
                      value: item.name,
                      label: item.name,
                    }))
                  : Array.isArray(field.options)
                    ? (field.options as Array<Record<string, unknown>>)
                        .map((option) => ({
                          value: typeof option.value === "string" ? option.value : "",
                          label: typeof option.label === "string" ? option.label : "",
                        }))
                        .filter((option) => option.value !== "")
                    : [];

            return {
              key,
              label: typeof field.label === "string" ? field.label : "",
              type,
              options,
            };
          })
          .filter((field): field is TrackedField => field !== null)
      : [];

    return (
      <TrackedDocumentClient
        templateCode={document.template.code}
        documentId={document.id}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        employees={enrichedEmployees}
        // «Заполнить за сегодня» — только сотрудникам точки документа.
        fillableEmployeeIds={rowsPointId ? [...pointEmployeeIds] : undefined}
        fields={fields}
        initialEntries={document.entries.map((entry) => ({
          id: entry.id,
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: ((entry.data as Record<string, unknown>) || {}) as Record<string, unknown>,
        }))}
        useV2={organization?.experimentalUiV2 ?? true}
      />
    );
  }

  if (document.template.code === CLIMATE_DOCUMENT_TEMPLATE_CODE) {
    // 2026-09-04: единый справочник помещений — строки климата связаны с
    // Room (нормы и имя из карточки помещения). У документа точки в выборе —
    // только её помещения (2026-10-31).
    const directoryBuildings = scopeDirectoryBuildings(
      await loadDirectoryBuildings(getActiveOrgId(session)),
      rowsPointId,
      configRoomIds(document.config, "rooms"),
    );
    return (
      // «Сегодня» — из пояса организации (см. TodayKeyProvider).
      <TodayKeyProvider value={todayKey}>
      <ClimateDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        autoFill={document.autoFill}
        employees={enrichedEmployees}
        // ФИО и должности в строках — включая уволенных, как в PDF.
        displayEmployees={displayEmployees}
        buildings={directoryBuildings}
        config={normalizeClimateDocumentConfig(document.config)}
        initialEntries={document.entries.map((entry) => ({
          id: entry.id,
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: normalizeClimateEntryData(entry.data),
        }))}
        useV2={organization?.experimentalUiV2 ?? true}
        pastDays={pastDays}
        viewer={{
          id: session.user.id,
          role: session.user.role,
          isRoot: session.user.isRoot === true,
        }}
      />
      </TodayKeyProvider>
    );
  }

  if (document.template.code === CLEANING_DOCUMENT_TEMPLATE_CODE) {
    // Документ точки — её помещения (2026-10-29: без выбранных помещений
    // журнал показывал помещения всей организации). Точки, где лежат уже
    // выбранные в документе помещения, остаются — их строки не пропадают.
    const selectedRoomIds = normalizeCleaningDocumentConfig(document.config).selectedRoomIds ?? [];
    const buildings = await db.building.findMany({
      where: rowsPointId
        ? {
            organizationId: getActiveOrgId(session),
            OR: [{ id: rowsPointId }, { rooms: { some: { id: { in: selectedRoomIds } } } }],
          }
        : { organizationId: getActiveOrgId(session) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        rooms: {
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            kind: true,
            // Cleaning unification: scope/days/detergent теперь живут на Room
            // (см. docs/superpowers/specs/2026-05-08-cleaning-unification.md).
            detergent: true,
            currentScope: true,
            generalScope: true,
            currentDays: true,
            generalDays: true,
            currentScheduleType: true,
            generalScheduleType: true,
            currentMonthDays: true,
            generalMonthDays: true,
            requirePhoto: true,
            // 2026-09-04: кто убирает / кто проверяет помещение.
            cleanerUserIds: true,
            verifierUserIds: true,
          },
        },
      },
    });
    // Документ точки, собранный до разделения по точкам: помещения других точек.
    const foreignRooms = rowsPointId
      ? countForeignRows(
          selectedRoomIds,
          new Set(buildings.filter((b) => b.id === rowsPointId).flatMap((b) => b.rooms.map((r) => r.id))),
          new Set(buildings.flatMap((b) => b.rooms.map((r) => r.id))),
        )
      : 0;
    return (
      <>
      <PointRowsNotice kind="rooms" count={foreignRooms} />
      <CleaningDocumentClient
        documentId={document.id}
        controlPeriodicity={controlPeriodicity}
        title={document.title}
        organizationName={organizationName}
        dateFrom={toDateKey(document.dateFrom)}
        dateTo={toDateKey(document.dateTo)}
        responsibleTitle={document.responsibleTitle}
        responsibleUserId={document.responsibleUserId}
        status={document.status}
        autoFill={document.autoFill}
        users={enrichedEmployees}
        buildings={buildings.map((b) => ({
          id: b.id,
          name: b.name,
          rooms: b.rooms.map((r) => ({
            id: r.id,
            name: r.name,
            kind: r.kind,
            detergent: r.detergent ?? "",
            currentScope: parseScopeSteps(r.currentScope),
            generalScope: parseScopeSteps(r.generalScope),
            currentDays: r.currentDays,
            generalDays: r.generalDays,
            currentScheduleType:
              r.currentScheduleType === "monthly" ? "monthly" : "weekly",
            generalScheduleType:
              r.generalScheduleType === "monthly" ? "monthly" : "weekly",
            currentMonthDays: Array.isArray(r.currentMonthDays)
              ? (r.currentMonthDays as string[]).filter(
                  (s) => typeof s === "string",
                )
              : [],
            generalMonthDays: Array.isArray(r.generalMonthDays)
              ? (r.generalMonthDays as string[]).filter(
                  (s) => typeof s === "string",
                )
              : [],
            requirePhoto: r.requirePhoto === true,
            cleanerUserIds: r.cleanerUserIds,
            verifierUserIds: r.verifierUserIds,
          })),
        }))}
        config={cleaningConfigForClient(normalizeCleaningDocumentConfig(document.config))}
        initialEntries={document.entries.map((entry) => ({
          id: entry.id,
          employeeId: entry.employeeId,
          date: toDateKey(entry.date),
          data: normalizeCleaningEntryData(entry.data),
        }))}
        hasTasksFlowIntegration={hasTasksFlowIntegration}
        useV2={organization?.experimentalUiV2 ?? true}
      />
      </>
    );
  }

  if (document.template.code === FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE) {
    return (
      <>
        <FinishedProductDocumentClient
          canRenameDish={employees.some(employee => employee.id === session.user.id && canEditDishNames(employee))}
          commissionDeclined={(await getJournalControls(getActiveOrgId(session))).brakerageSetup.finished_product === "declined"}
          documentId={document.id}
          currentUserId={session.user.id}
          controlPeriodicity={controlPeriodicity}
          title={document.title}
          organizationName={organizationName}
          dateFrom={toDateKey(document.dateFrom)}
          dateTo={toDateKey(document.dateTo)}
          status={document.status}
          initialConfig={normalizeFinishedProductDocumentConfig(document.config)}
          users={enrichedEmployees}
          responsibleUserId={document.responsibleUserId}
          verifierUserId={document.verifierUserId}
          useV2={organization?.experimentalUiV2 ?? true}
          pastDays={pastDays}
          serverTodayKey={todayKey}
          canManagePastSignatures={canManageWorkspace(session.user)}
        />
        {orderScansPanel}
      </>
    );
  }

  notFound();
}
