import { snapshotBeforeDelete } from "@/lib/journal-versions.server";
import { loadPastDaysPolicy, rejectJournalAutomation } from "@/lib/journal-controls.server";
import { journalApiErrors } from "@/lib/journal-api-errors";
import { NextResponse } from "next/server";
import { BrakerageInputError, isBrakerageJournalCode, mergeBrakerageConfig, parseKnownRowIds } from "@/lib/brakerage-row-merge";
import { readOrgCommission } from "@/lib/brakerage-commission-org";
import { withDocumentConfigLock } from "@/lib/document-config-lock";
import { commissionConfigView, isCommissionJournalCode, unsignedRows } from "@/lib/brakerage-commission";
import { getServerSession } from "@/lib/server-session";
import { recordAuditLog } from "@/lib/audit-log";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  normalizeClimateDocumentConfig,
} from "@/lib/climate-document";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  normalizeColdEquipmentDocumentConfig,
} from "@/lib/cold-equipment-document";
import {
  SENSOR_AUTOFILL_LOCKED_CODE,
  SENSOR_AUTOFILL_LOCKED_MESSAGE,
} from "@/lib/cold-sensor-autofill";
import { isColdSensorAutoFillEnabled } from "@/lib/cold-sensor-autofill.server";
import {
  TRAINING_PLAN_TEMPLATE_CODE,
  normalizeTrainingPlanConfig,
} from "@/lib/training-plan-document";
import {
  SANITATION_DAY_TEMPLATE_CODE,
  normalizeSanitationDayConfig,
} from "@/lib/sanitation-day-document";
import {
  CLEANING_DOCUMENT_TEMPLATE_CODE,
  CleaningConfigError,
  validateCleaningDocumentConfig,
  type CleaningDocumentConfig,
} from "@/lib/cleaning-document";
import {
  normalizeJournalDocumentStaffState,
  pickChangedConfigResponsible,
  normalizeJournalStaffBoundConfig,
} from "@/lib/journal-staff-binding";
import {
  CONTROL_PERIODICITY_CONFIG_KEY,
  alignControlPeriodicityWithConfig,
  sanitizeControlPeriodicity,
} from "@/lib/control-periodicity";
import { applyRoomResponsiblesToConfig } from "@/lib/cleaning-room-responsibles";
import {
  carryDocumentHeaderFields,
  withoutDocumentHeaderFields,
} from "@/lib/journal-header-carry";
import { carryAutoFillUndo } from "@/lib/journal-autofill-undo";
import { HEADER_TITLE_CONFIG_KEY, sanitizeHeaderTitle } from "@/lib/journal-header-title";
import { parseJournalPeriodsJson } from "@/lib/journal-period";
import { retitleForPeriodChange } from "@/lib/journal-document-retitle";
import { ORG_HEADER_NAME_CONFIG_KEY, sanitizeOrgJournalName } from "@/lib/org-journal-name";
import { syncDocumentToTasksFlow } from "@/lib/tasksflow-sync";
import { isJournalSupported } from "@/lib/tasksflow-adapters";
import { syncTodayMatrixChanges } from "@/lib/cleaning-cell-override-sync";
import { isManagementRole } from "@/lib/user-roles";
import { canManageWorkspace } from "@/lib/role-access";
import { isControlGroupMember } from "@/lib/permission-presets";
import { canWriteJournal, hasJournalAccess } from "@/lib/journal-acl";
import {
  ORG_ROSTER_WHERE,
  ORG_SIGNER_WHERE,
  resolveResponsibleChoice,
} from "@/lib/journal-roster";
import { findOrgUser } from "@/lib/journal-roster-db";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { documentRowsPointId } from "@/lib/document-point-rows";
import { staffAtBuildingWhere } from "@/lib/building-settings";
import { orgTodayKey } from "@/lib/timezone";
import { Prisma, TasksFlowOutboxStatus } from "@prisma/client";
import { buildDocumentTaskDeleteCommands } from "@/lib/journal-document-tasks-cleanup";
import { mergeSanitationTaskMarks } from "@/lib/general-cleaning-merge";
import { orgLockedResponse } from "@/lib/org-trial.server";
import {
  StaleCopyConflictError,
  buildPageConfigDigest,
  mergeStaleCopy,
  parseStaleDigest,
} from "@/lib/stale-copy-merge";

/**
 * Журналы, которые ведут собственную дату окончания в шапке бланка
 * (`config.finishedAt`). Закрытие документа проставляет её, только если
 * человек не заполнил дату сам.
 */
const FINISHED_AT_JOURNAL_CODES = new Set([
  "accident_journal",
  "complaint_register",
  "daily_samples",
  "vitaminization",
  "ration_control",
  "transport_temperature",
  "tableware_breakage",
  "pool_water_control",
  "inventory_condition",
  "presterilization",
  "instrument_sterilization",
  "medical_waste_b",
  "batch_release",
  "fryer_oil",
  "intensive_cooling",
  "perishable_rejection",
]);

function isValidDate(value: Date) {
  return Number.isFinite(value.getTime());
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  const errors = await journalApiErrors(request, session?.user);
  if (!session) return errors.response("UNAUTHORIZED");

  const doc = await db.journalDocument.findUnique({
    where: { id },
    include: {
      template: true,
      entries: {
        orderBy: [{ employeeId: "asc" }, { date: "asc" }],
      },
    },
  });

  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return errors.response("DOCUMENT_NOT_FOUND");
  }

  // ACL: документы могут содержать PII (med_books — мед-книжки,
  // health_check — допуск к работе, …). Без hasJournalAccess любой
  // staff org-и читал содержимое любого документа.
  const aclActor = {
    id: session.user.id,
    role: session.user.role,
    isRoot: session.user.isRoot === true,
  };
  if (doc.template?.code && !(await hasJournalAccess(aclActor, doc.template.code))) {
    return errors.response("DOCUMENT_NOT_FOUND");
  }

  // Сотрудники для строк сетки: у документа точки — люди этой точки и те,
  // кто уже есть в записях (2026-11-01, «точка видит только своё»).
  const pointStaff = staffAtBuildingWhere(await documentRowsPointId(doc.organizationId, doc.buildingId));
  const entryEmployeeIds = [...new Set(doc.entries.map((entry) => entry.employeeId).filter(Boolean))];
  const employees = await db.user.findMany({
    where: {
      organizationId: getActiveOrgId(session),
      isActive: true,
      ...(pointStaff.OR ? { OR: [...pointStaff.OR, { id: { in: entryEmployeeIds } }] } : {}),
    },
    select: { id: true, name: true, role: true, positionTitle: true },
    orderBy: { name: "asc" },
  });

  return NextResponse.json({ document: doc, employees });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  const errors = await journalApiErrors(request, session?.user);
  if (!session) return errors.response("UNAUTHORIZED");

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const orgLocked = await orgLockedResponse(getActiveOrgId(session));
  if (orgLocked) return orgLocked;

  const doc = await db.journalDocument.findUnique({ where: { id } });
  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return errors.response("DOCUMENT_NOT_FOUND");
  }
  // Контроль-группа проверяет, а не заполняет: правка и закрытие документа
  // ей запрещены даже с ролью руководителя (ACL — src/lib/journal-acl.ts).
  if (isControlGroupMember(session.user)) {
    return errors.response("MANAGEMENT_REQUIRED");
  }

  // Оборванный или пустой запрос — это ошибка клиента, а не 500 сервера.
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return errors.response("EMPTY_REQUEST");
  }
  if (body.autoFill === true) {
    if (doc.templateId) {
      const tpl = await db.journalTemplate.findUnique({
        where: { id: doc.templateId },
        select: { code: true },
      });
      if (
        tpl?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE &&
        (await isColdSensorAutoFillEnabled(doc.organizationId))
      ) {
        return NextResponse.json(
          { error: SENSOR_AUTOFILL_LOCKED_MESSAGE, code: SENSOR_AUTOFILL_LOCKED_CODE },
          { status: 403 }
        );
      }
    }
    if (doc.autoFill !== true) {
      const blocked = await rejectJournalAutomation(doc.organizationId, "autoFill");
      if (blocked) return blocked;
    }
  }
  const data: Record<string, unknown> = {};
  /** Ответственный взят из выбора внутри `config` (а не из явного поля тела). */
  let responsibleFromConfig = false;
  const needsTemplateLookup =
    doc.templateId &&
    (body.config !== undefined ||
      body.responsibleTitle !== undefined ||
      body.responsibleUserId !== undefined);
  // Смена статуса тоже должна знать код журнала — по нему решается,
  // заполнять ли `config.finishedAt` при закрытии.
  const needsTemplateForStatus = Boolean(doc.templateId) && body.status !== undefined;
  const template = needsTemplateLookup || needsTemplateForStatus
    ? await db.journalTemplate.findUnique({
        where: { id: doc.templateId },
        select: { code: true },
      })
    : null;

  // ПОЧЕМУ: у ППР, поверки, поломок, интенсивного охлаждения и перечня
  // стекла ВСЕ записи журнала лежат в `config`. При management-only PATCH
  // рядовой сотрудник с доступом к журналу не мог внести ни одной записи.
  // Поэтому PATCH, меняющий ТОЛЬКО `config` активного документа, разрешён
  // тому, у кого есть право записи в этот журнал. Любое другое поле
  // (status, title, dateFrom/dateTo, responsibleUserId, шапка…) остаётся
  // management-only — как раньше.
  if (!isManagementRole(session.user.role)) {
    // `baseDigest` — служебный отпечаток загруженной копии, не правка.
    const touchedKeys = Object.keys(body ?? {}).filter(
      (key) => body[key] !== undefined && key !== "baseDigest"
    );
    const configOnly =
      touchedKeys.length > 0 && touchedKeys.every((key) => key === "config");
    const canEditConfig =
      configOnly &&
      doc.status === "active" &&
      Boolean(template?.code) &&
      (await canWriteJournal(
        {
          id: session.user.id,
          role: session.user.role,
          isRoot: session.user.isRoot === true,
        },
        template!.code
      ));
    if (!canEditConfig) {
      return errors.response("MANAGEMENT_REQUIRED");
    }
  }
  // Ростер документа — живые сотрудники этой организации без ROOT: только
  // их можно поставить ответственным и подставить в поля бланка.
  const allUsers =
    needsTemplateLookup
      ? await db.user.findMany({
          where: {
            organizationId: getActiveOrgId(session),
            // Бракераж: в сверку сотрудников конфига входит и сторонняя
            // комиссия, иначе привязка её членов обнулялась бы при каждом
            // сохранении (normalizeJournalEntryStaffData).
            ...(isCommissionJournalCode(template?.code) ? ORG_SIGNER_WHERE : ORG_ROSTER_WHERE),
          },
          select: {
            id: true,
            name: true,
            role: true,
            positionTitle: true,
            // Должность из справочника: без неё перештамповка писала в строки
            // устаревший positionTitle или лейбл роли.
            jobPosition: { select: { name: true } },
            // Автоподстановка ответственного пропускает «смотрящих».
            permissionPreset: true,
          },
          orderBy: [{ role: "asc" }, { name: "asc" }],
        })
      : [];

  // Выбор ответственного — только если прислали ДРУГОГО человека. Часть
  // клиентов (уборка, контроль стекла) шлёт текущего ответственного при
  // каждом сохранении: это не выбор, и уволенный ответственный не должен
  // блокировать сохранение ячеек.
  const bodyResponsibleId =
    typeof body.responsibleUserId === "string" ? body.responsibleUserId.trim() : "";
  const responsibleChosen =
    body.responsibleUserId !== undefined && bodyResponsibleId !== (doc.responsibleUserId ?? "");

  // Явно выбранный ответственный обязан быть сотрудником организации.
  // Пустая строка / null — «снять ответственного», это законно.
  if (responsibleChosen) {
    const choice = resolveResponsibleChoice({
      bodyUserId: body.responsibleUserId,
      orgUserIds: new Set(allUsers.map((user) => user.id)),
    });
    if ("error" in choice) {
      return errors.response("responsible-not-in-org");
    }
  }

  if (
    doc.status === "closed" &&
    [
      "title",
      "autoFill",
      "responsibleTitle",
      "responsibleUserId",
      "config",
      "controlPeriodicity",
      "headerOrgName",
      "headerTitle",
      "dateFrom",
      "dateTo",
    ].some((key) => body[key] !== undefined)
  ) {
    return errors.response("DOCUMENT_CLOSED");
  }

  if (body.status !== undefined && !["active", "closed"].includes(body.status)) {
    return errors.response("INVALID_DOCUMENT_STATUS");
  }

  let nextDateFrom = body.dateFrom !== undefined ? new Date(body.dateFrom) : new Date(doc.dateFrom);
  let nextDateTo = body.dateTo !== undefined ? new Date(body.dateTo) : new Date(doc.dateTo);

  if (!isValidDate(nextDateFrom) || !isValidDate(nextDateTo)) {
    return errors.response("INVALID_DOCUMENT_PERIOD");
  }

  if (nextDateFrom > nextDateTo) {
    return errors.response("REVERSED_DOCUMENT_PERIOD");
  }

  // Защита от случайного сжатия документа.
  //
  // Несколько UI-клиентов (accident-document-client, complaint-documents-
  // client, ppe-issuance-document-client, intensive-cooling-document-client,
  // equipment-cleaning-documents-client) при сохранении строки/конфига
  // отправляют `dateFrom` и `dateTo`, заданные одинаковыми (= одна дата).
  // Это правильно только при создании single-day мероприятия. Но если
  // существующий документ был многомесячным/годовым/perpetual — такой
  // PATCH сжимает его в один день, после чего:
  //   1. На /journals snippet `dateFrom <= today AND dateTo >= today`
  //      перестаёт его находить → checkbox «Создать документы»
  //      возвращается, хотя документ есть.
  //   2. POST /api/integrations/tasksflow/bulk-assign-today тоже не
  //      находит и создаёт ВТОРОЙ документ для того же шаблона.
  // Полностью клиентский фикс невозможен — слишком много мест. Поэтому
  // здесь, на сервере, отказываемся СОКРАЩАТЬ период, если каллер не
  // передал явный `shrinkPeriod: true`. Расширение периода и обновление
  // dateFrom не блокируются — они никогда не приводят к этому багу.
  const oldFrom = new Date(doc.dateFrom).getTime();
  const oldTo = new Date(doc.dateTo).getTime();
  const newFrom = nextDateFrom.getTime();
  const newTo = nextDateTo.getTime();
  const oldSpansMultipleDays = oldTo - oldFrom > 24 * 60 * 60 * 1000;
  const newWouldBeSingleDay = newTo - newFrom < 24 * 60 * 60 * 1000;
  const shrinkRequested = body.shrinkPeriod === true;
  if (oldSpansMultipleDays && newWouldBeSingleDay && !shrinkRequested) {
    nextDateFrom = new Date(doc.dateFrom);
    nextDateTo = new Date(doc.dateTo);
  }

  if (
    template?.code &&
    (body.config !== undefined ||
      body.responsibleTitle !== undefined ||
      body.responsibleUserId !== undefined)
  ) {
    const baseConfig =
      body.config !== undefined
        ? template.code === CLIMATE_DOCUMENT_TEMPLATE_CODE
          ? normalizeClimateDocumentConfig(body.config)
          : template.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE
          ? normalizeColdEquipmentDocumentConfig(body.config)
          : template.code === TRAINING_PLAN_TEMPLATE_CODE
          ? normalizeJournalStaffBoundConfig(
              template.code,
              normalizeTrainingPlanConfig(body.config),
              allUsers
            )
          : template.code === SANITATION_DAY_TEMPLATE_CODE
          ? (() => {
              const normalized = normalizeJournalStaffBoundConfig(
                template.code,
                normalizeSanitationDayConfig(body.config),
                allUsers
              ) as Record<string, unknown>;
              return {
                ...normalized,
                year:
                  typeof normalized.year === "number"
                    ? normalized.year
                    : nextDateFrom.getUTCFullYear(),
                documentDate:
                  typeof normalized.documentDate === "string" &&
                  normalized.documentDate
                    ? normalized.documentDate
                    : nextDateFrom.toISOString().slice(0, 10),
              };
            })()
          : normalizeJournalStaffBoundConfig(template.code, body.config, allUsers)
        : doc.config;

    const normalizedDocumentState = normalizeJournalDocumentStaffState(
      template.code,
      {
        config: baseConfig,
        responsibleUserId:
          body.responsibleUserId !== undefined
            ? body.responsibleUserId
            : doc.responsibleUserId,
        responsibleTitle:
          body.responsibleTitle !== undefined
            ? body.responsibleTitle
            : doc.responsibleTitle,
      },
      allUsers,
      // Раньше при каждом сохранении ячейки, если ответственный документа
      // не находился в ростере, сюда подставлялся «кто-нибудь» (владелец),
      // и он молча становился ответственным журнала.
      { allowFallbackUser: false }
    );

    if (body.config !== undefined) {
      // Server-side validation для cleaning rooms-mode — отсекаем
      // невалидные конфиги ДО save'а чтобы юзер увидел понятную ошибку,
      // а не silent-fail в bulk-assign.
      if (template.code === CLEANING_DOCUMENT_TEMPLATE_CODE) {
        try {
          // Валидируем ЭФФЕКТИВНЫЙ конфиг: уборщики могут быть назначены
          // помещениям (Room.cleanerUserIds), а не выбраны в пуле
          // документа — такой документ валиден.
          const rawCleaningConfig =
            normalizedDocumentState.config as CleaningDocumentConfig;
          const roomsForValidation = await db.room.findMany({
            where: {
              id: { in: rawCleaningConfig.selectedRoomIds ?? [] },
              building: { organizationId: doc.organizationId },
            },
            select: { id: true, cleanerUserIds: true, verifierUserIds: true },
          });
          validateCleaningDocumentConfig(
            applyRoomResponsiblesToConfig(rawCleaningConfig, roomsForValidation),
          );
        } catch (err) {
          return errors.response(err instanceof CleaningConfigError ? err.code : "INVALID_DOCUMENT_CONFIG");
        }
      }
      data.config = normalizedDocumentState.config;
    }

    // Ответственного меняем, только когда его выбрали этим запросом:
    //   • пришёл `responsibleUserId` (выбор в настройках документа) —
    //     пишем то, что выбрали (id уже проверен выше);
    //   • ответственный выбран ВНУТРИ конфига и отличается от прежнего
    //     конфига: диалоги настроек реестров пишут выбор в
    //     `defaultResponsibleUserId` / `responsibleEmployeeId` /
    //     `approveEmployeeId` и шлют только `config`.
    // Сохранение строк и ячеек присылает прежний выбор в конфиге — такой
    // запрос ответственного не трогает, даже если у документа его нет.
    const configChoice =
      body.responsibleUserId === undefined && body.config !== undefined
        ? pickChangedConfigResponsible({
            templateCode: template.code,
            previousConfig: doc.config,
            nextConfig: normalizedDocumentState.config,
            users: allUsers,
          })
        : null;
    if (responsibleChosen) {
      data.responsibleUserId = normalizedDocumentState.responsibleUserId;
      data.responsibleTitle = normalizedDocumentState.responsibleTitle;
    } else if (configChoice && configChoice.responsibleUserId !== doc.responsibleUserId) {
      data.responsibleUserId = configChoice.responsibleUserId;
      data.responsibleTitle = configChoice.responsibleTitle;
      responsibleFromConfig = true;
    } else if (body.responsibleTitle !== undefined) {
      data.responsibleTitle = normalizedDocumentState.responsibleTitle;
    }

    // Новый ответственный — в шапке его должность из карточки сотрудника,
    // как при создании документа, а не название роли («Шеф-повар»).
    if (
      typeof data.responsibleUserId === "string" &&
      data.responsibleUserId &&
      data.responsibleUserId !== doc.responsibleUserId
    ) {
      const chosen = await findOrgUser(getActiveOrgId(session), data.responsibleUserId);
      const positionName = chosen?.jobPositionName || chosen?.positionTitle || "";
      if (positionName) data.responsibleTitle = positionName;
    }
  }

  if (body.title !== undefined) data.title = body.title;
  // Период поменяли — автоназвание старого периода получает новый период
  // («Журнал — декабрь 2026» → «Журнал — ноябрь 2026»). Своё название
  // человека не трогаем (`journal-document-retitle.ts`).
  {
    const oldPeriod = {
      dateFrom: new Date(doc.dateFrom).toISOString().slice(0, 10),
      dateTo: new Date(doc.dateTo).toISOString().slice(0, 10),
    };
    const newPeriod = {
      dateFrom: nextDateFrom.toISOString().slice(0, 10),
      dateTo: nextDateTo.toISOString().slice(0, 10),
    };
    const periodChanged =
      (body.dateFrom !== undefined || body.dateTo !== undefined) &&
      (oldPeriod.dateFrom !== newPeriod.dateFrom || oldPeriod.dateTo !== newPeriod.dateTo);
    const titleToSave = typeof body.title === "string" ? body.title : doc.title;
    if (periodChanged && doc.templateId && titleToSave) {
      const [titleTemplate, periodOrg] = await Promise.all([
        template?.code
          ? Promise.resolve(template)
          : db.journalTemplate.findUnique({ where: { id: doc.templateId }, select: { code: true } }),
        db.organization.findUnique({
          where: { id: doc.organizationId },
          select: { journalPeriods: true },
        }),
      ]);
      if (titleTemplate?.code) {
        const retitled = retitleForPeriodChange({
          templateCode: titleTemplate.code,
          title: titleToSave,
          oldPeriod,
          newPeriod,
          overrides: parseJournalPeriodsJson(periodOrg?.journalPeriods ?? null),
        });
        if (retitled !== titleToSave) data.title = retitled;
      }
    }
  }
  // Бракераж с комиссией (готовая продукция; скоропорт — с меткой сервера
  // `commissionEnabled`): без подписи хотя бы одного члена комиссии строку не
  // закрыть, а значит и журнал не закончить (владелец, 2026-09-21).
  if (body.status === "closed" && doc.status !== "closed" && isCommissionJournalCode(template?.code)) {
    const pending = unsignedRows(commissionConfigView(template?.code, doc.config));
    if (pending.length > 0) {
      return errors.unsignedRows(pending);
    }
  }
  if (body.status !== undefined) data.status = body.status;
  if (body.autoFill !== undefined) data.autoFill = body.autoFill;
  if (body.config !== undefined && data.config === undefined) data.config = body.config;

  // Поля бумажной шапки — периодичность контроля, название организации и
  // название документа «только в этом документе» — живут в config, но
  // принадлежат шапке, а не журналу:
  //
  //   1. копию из присланного `config` не берём: клиент держит конфиг,
  //      загруженный до правки шапки, и вернул бы старый текст; прежние
  //      значения переносятся из документа (тот же перенос страхует все
  //      остальные записи конфига — хук в src/lib/db.ts);
  //   2. меняют их только явные поля тела: `controlPeriodicity` (модалка
  //      «Настройки журнала», шапка), `headerOrgName`, `headerTitle`
  //      (шапка документа). Пустая строка — «убрать»: у периодичности это
  //      скрытая строка шапки, у названий — возврат к общему.
  //
  // Обратная совместимость: если ключа нет ни там, ни там — ничего не пишем,
  // на чтении `readControlPeriodicity()` вернёт дефолт шаблона.
  {
    const previousConfig =
      doc.config && typeof doc.config === "object" && !Array.isArray(doc.config)
        ? (doc.config as Record<string, unknown>)
        : null;

    if (data.config !== undefined) {
      data.config = carryDocumentHeaderFields(
        previousConfig,
        withoutDocumentHeaderFields(data.config)
      );
      // Журнал отката автозаполнения ведёт сервер: копия клиента устарела,
      // нормализатор журнала его выбрасывает — берём из документа.
      data.config = carryAutoFillUndo(previousConfig, data.config);
    }

    const headerEdits: Record<string, string> = {};
    if (body.controlPeriodicity !== undefined) {
      headerEdits[CONTROL_PERIODICITY_CONFIG_KEY] = sanitizeControlPeriodicity(
        body.controlPeriodicity
      );
    }
    if (body.headerOrgName !== undefined) {
      headerEdits[ORG_HEADER_NAME_CONFIG_KEY] = sanitizeOrgJournalName(body.headerOrgName);
    }
    if (body.headerTitle !== undefined) {
      headerEdits[HEADER_TITLE_CONFIG_KEY] = sanitizeHeaderTitle(body.headerTitle);
    }
    if (Object.keys(headerEdits).length > 0) {
      const baseConfig =
        data.config !== undefined &&
        data.config &&
        typeof data.config === "object" &&
        !Array.isArray(data.config)
          ? (data.config as Record<string, unknown>)
          : previousConfig ?? {};
      data.config = { ...baseConfig, ...headerEdits };
    }

    // Холодильники и климат: стандартная периодичность следует числу
    // замеров в смену («один раз» / «в начале и в конце»…); свой текст
    // владельца не трогаем (`control-periodicity.ts`).
    if (data.config !== undefined) {
      data.config = alignControlPeriodicityWithConfig(template?.code, data.config, previousConfig);
    }
  }

  // Дата закрытия документа. ПОЧЕМУ: её нигде не хранили, и шапка
  // «Окончен» печатала то `dateTo`, то `new Date()` — при каждой
  // перепечатке новая дата. Схему БД не трогаем: пишем в `config.closedAt`
  // день по поясу организации.
  if (body.status !== undefined && body.status !== doc.status) {
    const org = await db.organization.findUnique({
      where: { id: doc.organizationId },
      select: { timezone: true },
    });
    const closedDayKey = orgTodayKey(org?.timezone ?? undefined);
    const baseConfig =
      data.config !== undefined &&
      data.config &&
      typeof data.config === "object" &&
      !Array.isArray(data.config)
        ? ({ ...(data.config as Record<string, unknown>) } as Record<string, unknown>)
        : doc.config && typeof doc.config === "object" && !Array.isArray(doc.config)
          ? ({ ...(doc.config as Record<string, unknown>) } as Record<string, unknown>)
          : {};
    if (body.status === "closed") {
      baseConfig.closedAt = closedDayKey;
      // У аварий, претензий, фритюра и интенсивного охлаждения своя дата
      // окончания в шапке. Уже проставленную не трогаем — её ставил человек.
      if (
        template?.code &&
        FINISHED_AT_JOURNAL_CODES.has(template.code) &&
        !(
          typeof baseConfig.finishedAt === "string" &&
          baseConfig.finishedAt.trim() !== ""
        )
      ) {
        baseConfig.finishedAt = closedDayKey;
      }
    } else {
      delete baseConfig.closedAt;
    }
    data.config = baseConfig;
  }

  if (body.dateFrom !== undefined) data.dateFrom = nextDateFrom;
  if (body.dateTo !== undefined) data.dateTo = nextDateTo;

  // Бракеражи: строки, добавленные по QR и подписанные комиссией, пока
  // страница была открыта, не затираются — слияние под блокировкой
  // документа (см. brakerage-row-merge.ts).
  //
  // Остальные журналы: страница документа присылает отпечаток того, что
  // загрузила (`baseDigest`, см. journal-stale-copy.client.ts). Тогда
  // присланный конфиг сливается с текущим под той же блокировкой: строки и
  // значения, записанные после загрузки (накладная, Меркурий, QR, TasksFlow,
  // внешний API), не стираются старой копией (stale-copy-merge.ts). Без
  // отпечатка — прежняя запись целиком.
  const staleBase =
    data.config !== undefined &&
    !isBrakerageJournalCode(template?.code) &&
    template?.code !== SANITATION_DAY_TEMPLATE_CODE
      ? parseStaleDigest((body as { baseDigest?: unknown }).baseDigest)
      : null;
  let updated;
  // «Правка прошлых дней» спецрежима: руководитель отмечает и снимает подписи
  // комиссии в строках прошлых дней окна (`manualSignatureRowIds` — строки,
  // где он их правил; остальные строки сливаются как обычно). Правило — то же,
  // что у кнопки на странице документа: ведёт кабинет, не «только смотрит»
  // (этап 3, AC17).
  const manualSignatureRowIds = parseKnownRowIds((body as { manualSignatureRowIds?: unknown }).manualSignatureRowIds);
  const manualSignatures =
    isBrakerageJournalCode(template?.code) &&
    data.config !== undefined &&
    manualSignatureRowIds &&
    manualSignatureRowIds.size > 0 &&
    canManageWorkspace(session.user)
      ? await (async () => {
          const pastDays = await loadPastDaysPolicy(doc.organizationId);
          if (!pastDays.allowed) return null;
          const org = await db.organization.findUnique({ where: { id: doc.organizationId }, select: { timezone: true } });
          return {
            pastDays,
            todayKey: orgTodayKey(org?.timezone ?? undefined),
            templateCode: template!.code,
            now: new Date().toISOString(),
            rowIds: manualSignatureRowIds,
          };
        })()
      : null;
  const orgCommissionMember = template?.code === "finished_product" && (await readOrgCommission(doc.organizationId, template.code, doc.buildingId)).some(member => member.employeeId === session.user.id);
  try {
  updated =
    isBrakerageJournalCode(template?.code) && data.config !== undefined
      ? await withDocumentConfigLock(id, async (locked) => ({
          config: mergeBrakerageConfig({
            incoming: data.config,
            current: locked.config,
            knownRowIds: parseKnownRowIds((body as { knownRowIds?: unknown }).knownRowIds),
            finishedProductActorId: template?.code === "finished_product" ? session.user.id : undefined,
            finishedProductCommissionMember: orgCommissionMember,
            manualSignatures,
          }) as Prisma.InputJsonValue,
          data: { ...data, config: undefined },
          result: true,
        })).then(() => db.journalDocument.findUniqueOrThrow({ where: { id } }))
      : template?.code === SANITATION_DAY_TEMPLATE_CODE && data.config !== undefined
      ? // График генуборок: отметки из задач TasksFlow / QR, пришедшие,
        // пока страница была открыта, не затираются — слияние под той же
        // блокировкой документа, что и у адаптера (general-cleaning-merge.ts).
        await withDocumentConfigLock(id, async (locked) => ({
          config: mergeSanitationTaskMarks({
            incoming: data.config,
            current: locked.config,
          }) as unknown as Prisma.InputJsonValue,
          data: { ...data, config: undefined },
          result: true,
        })).then(() => db.journalDocument.findUniqueOrThrow({ where: { id } }))
      : staleBase
      ? await withDocumentConfigLock(id, async (locked) => {
          // Лог отката автозаполнения ведёт только сервер: в отпечаток он не
          // входит и после слияния берётся из документа под блокировкой.
          const merged = carryAutoFillUndo(
            locked.config,
            mergeStaleCopy(staleBase, carryAutoFillUndo({}, data.config), locked.config)
          );
          const lockedData: Record<string, unknown> = { ...data, config: undefined };
          // «Выбор ответственного» в конфиге сверялся со старой копией: если
          // слияние оставило в конфиге выбор, сделанный в другом месте, колонку
          // документа не трогаем — иначе она разошлась бы с конфигом.
          if (responsibleFromConfig && template?.code) {
            const choice = pickChangedConfigResponsible({
              templateCode: template.code,
              previousConfig: locked.config,
              nextConfig: merged,
              users: allUsers,
            });
            if (!choice || choice.responsibleUserId === locked.responsibleUserId) {
              delete lockedData.responsibleUserId;
              delete lockedData.responsibleTitle;
            }
          }
          return {
            config: merged as Prisma.InputJsonValue,
            data: lockedData as Prisma.JournalDocumentUpdateInput,
            result: true,
          };
        }).then(() => db.journalDocument.findUniqueOrThrow({ where: { id } }))
      : await db.journalDocument.update({ where: { id }, data });
  } catch (error) {
    if (error instanceof BrakerageInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof StaleCopyConflictError) return errors.response("DOCUMENT_CHANGED");
    throw error;
  }

  if (manualSignatures) {
    await recordAuditLog({
      request,
      session,
      organizationId: doc.organizationId,
      action: "journal.brakerage_manual_sign",
      entity: "JournalDocument",
      entityId: id,
      details: { rows: [...manualSignatures.rowIds], pastDaysLimit: manualSignatures.pastDays.limitDays },
    });
  }

  // Fire-and-forget TasksFlow sync for journals whose adapter is
  // registered (see src/lib/tasksflow-adapters/index.ts). Sync runs
  // after the local save completes, so a TasksFlow outage never blocks
  // the user's edit. Errors are surfaced through the integration log
  // (see lastSyncAt + the report). We don't await the result on the
  // response path because the journal UI auto-refreshes and a blocking
  // third-party call would tank the perceived save latency.
  if (
    body.config !== undefined &&
    isJournalSupported(template?.code)
  ) {
    void syncDocumentToTasksFlow({
      documentId: id,
      organizationId: getActiveOrgId(session),
    }).catch((err) => {
      console.error("[tasksflow-sync] patch hook failed", err);
    });
  }

  // Live cell-edit sync для cleaning: если поменялась ячейка
  // СЕГОДНЯШНЕГО дня в matrix — upsert/delete override-задачу в TasksFlow
  // мгновенно, не дожидаясь следующего bulk-assign. T → G в ячейке
  // → у уборщицы в TF меняется (или появляется) задача «🧹 Генеральная
  // уборка · цех X». Fire-and-forget — TF outage не блокирует save.
  if (
    template?.code === "cleaning" &&
    body.config !== undefined &&
    typeof body.config === "object" &&
    body.config !== null
  ) {
    const prevMatrix =
      ((doc.config as { matrix?: Record<string, Record<string, string>> })
        ?.matrix ?? {}) as Record<string, Record<string, string>>;
    // Итоговая матрица, а не присланная: отметка из TasksFlow, сохранённая
    // слиянием, — не «правка ячейки», задачу из-за неё трогать нельзя.
    const nextMatrix =
      (((updated.config ?? body.config) as { matrix?: Record<string, Record<string, string>> } | null)
        ?.matrix ?? {}) as Record<string, Record<string, string>>;
    const todayKey = new Date().toISOString().slice(0, 10);
    void syncTodayMatrixChanges({
      documentId: id,
      organizationId: getActiveOrgId(session),
      prevMatrix,
      nextMatrix,
      todayKey,
    }).catch((err) => {
      console.error("[cleaning-cell-override] hook failed", err);
    });
  }

  // Новая база страницы — то, что она прислала (в серверном виде): строки,
  // которые сервер сохранил сверх присланного, в неё не входят, и следующее
  // сохранение их тоже не сотрёт.
  return NextResponse.json({
    document: updated,
    // Не уложился в бюджет — `null`: дальше страница сохраняет по-старому.
    ...(staleBase ? { baseDigest: buildPageConfigDigest(carryAutoFillUndo({}, data.config)) } : {}),
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  const errors = await journalApiErrors(request, session?.user);
  if (!session) return errors.response("UNAUTHORIZED");

  if (!isManagementRole(session.user.role) || isControlGroupMember(session.user)) {
    return errors.response("MANAGEMENT_REQUIRED");
  }

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const doc = await db.journalDocument.findUnique({ where: { id } });
  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return errors.response("DOCUMENT_NOT_FOUND");
  }

  // Задачи TasksFlow этого документа: локальные ссылки удаляем сами, а
  // удаление самих задач кладём в outbox (П-12/П-15/П-19 — см.
  // `journal-document-tasks-cleanup.ts`). Прямых вызовов TF API здесь нет.
  const links = await db.tasksFlowTaskLink.findMany({
    where: { journalDocumentId: id },
    select: { integrationId: true, tasksflowTaskId: true },
  });
  const commands = buildDocumentTaskDeleteCommands({
    organizationId: doc.organizationId,
    journalDocumentId: id,
    links,
  });

  // Резервные копии (2026-12-15): удалённый документ восстанавливается из
  // версии «Перед удалением». Не сохранилась — не удаляем.
  const saved = await snapshotBeforeDelete({
    organizationId: doc.organizationId,
    documentIds: [id],
    actor: { id: session.user.id, name: session.user.name ?? null },
  });
  if (!saved) {
    return NextResponse.json(
      { error: "Не удалось сохранить резервную копию документа — удаление отменено. Попробуйте ещё раз." },
      { status: 500 }
    );
  }

  await db.$transaction(async (tx) => {
    for (const command of commands) {
      // Дубль по idempotencyKey — команда уже в очереди с прошлой попытки.
      await tx.tasksFlowOutbox
        .create({
          data: {
            integrationId: command.integrationId,
            organizationId: command.organizationId,
            idempotencyKey: command.idempotencyKey,
            action: command.action,
            payload: command.payload as Prisma.InputJsonValue,
            status: TasksFlowOutboxStatus.pending,
          },
        })
        .catch((err: unknown) => {
          if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === "P2002"
          ) {
            return null;
          }
          throw err;
        });
    }
    await tx.tasksFlowTaskLink.deleteMany({ where: { journalDocumentId: id } });
    await tx.journalDocument.delete({ where: { id } });
  });

  return NextResponse.json({ success: true, tasksQueuedForDeletion: commands.length });
}
