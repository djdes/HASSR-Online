import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { reconcileEntryStaffFields } from "@/lib/journal-staff-binding";
import { isManagementRole } from "@/lib/user-roles";
import {
  isCellLocked,
  PAST_DAY_LOCKED_MESSAGE,
  type AutomationLockContext,
} from "@/lib/closed-day";
import { canWriteJournal } from "@/lib/journal-acl";
import { COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE } from "@/lib/cold-equipment-document";
import {
  SENSOR_AUTOFILL_LOCKED_CODE,
  SENSOR_AUTOFILL_LOCKED_MESSAGE,
  isColdSensorEntryMutationAllowed,
  mergeColdSensorCorrections,
} from "@/lib/cold-sensor-autofill";
import { isColdSensorAutoFillEnabled } from "@/lib/cold-sensor-autofill.server";
import { processColdEquipmentEntryDeviations } from "@/lib/temperature-deviations";
import {
  checkEntrySourceWrite,
  checkEntryWrite,
  isValidDate,
  loadEntryWriteContext,
  logPastDayOverride,
  maybeTriggerColdEquipmentCapaDetection,
  toEntryDateKey,
  toPrismaJsonValue,
  type EntryWriteActor,
  type EntryWriteDoc,
} from "@/lib/journal-entry-write";
import { checkEntryScope } from "@/lib/journal-entry-write";
import { pastDayOpen } from "@/lib/journal-entry-scope";
import { entryDeleteTarget, type EntryDeleteBody } from "@/lib/journal-entry-delete";
import { decideEntryMove } from "@/lib/tracked-document";
import { findHygieneAdmissionViolation } from "@/lib/hygiene-admission-guard";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { journalApiErrors } from "@/lib/journal-api-errors";
import { mergeEntryDataLocked, readEntryStaleBase } from "@/lib/journal-entry-stale.server";
import { StaleCopyConflictError } from "@/lib/stale-copy-merge";

/**
 * Контекст автоматического запрета «день в день» — для PATCH/DELETE,
 * которым нужен только он. Полный контекст (плюс `lockPastDayEdits`)
 * живёт в `@/lib/journal-entry-write` и общий с bulk-роутом.
 */
async function loadAutomationLockContext(
  doc: EntryWriteDoc
): Promise<AutomationLockContext> {
  return (await loadEntryWriteContext(doc)).automation;
}

/**
 * PUT — upsert a single grid cell (employee + date + data).
 * Called on each cell edit in the grid UI.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const doc = await db.journalDocument.findUnique({
    where: { id: documentId },
    include: { template: { select: { code: true } } },
  });
  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }

  if (doc.status === "closed") {
    return NextResponse.json({ error: "Документ закрыт" }, { status: 400 });
  }

  // ACL: PUT не проверял canWriteJournal — любой authenticated юзер мог
  // через прямой fetch писать в grid любого journal-документа org-и.
  const aclActor = {
    id: session.user.id,
    role: session.user.role,
    isRoot: session.user.isRoot === true,
  };
  if (doc.template?.code && !(await canWriteJournal(aclActor, doc.template.code))) {
    return NextResponse.json({ error: "Нет доступа к этому журналу" }, { status: 403 });
  }

  const body = await request.json();
  const { employeeId, date, data } = body;
  // Правка существующей строки шлёт её id: без него смена даты или
  // сотрудника делала upsert по новой паре и оставляла дубль.
  const entryId = typeof body.entryId === "string" && body.entryId ? body.entryId : null;

  if (!employeeId || !date || !data) {
    return NextResponse.json({ error: "employeeId, date, data обязательны" }, { status: 400 });
  }

  // Аккаунтабилити: рядовой сотрудник заполняет только СВОЮ строку и
  // только сегодняшний день. Раньше принимался произвольный employeeId —
  // Алёна могла прямым fetch'ем записать «выполнено» на строку коллеги
  // Бори и подделать его подпись. День проверяем потому, что журнал
  // санитарного контроля подтверждает: проверка была В ТОТ день.
  //
  // Руководство и ответственный за журнал этим правилом не связаны — им
  // положено исправлять чужие ошибки, в том числе вчерашние.
  //
  // Спецрежим «Правка прошлых дней» (2026-11-25) открывает сотруднику его
  // строку и за прошлые дни в окне — правило в `writeCtx.pastDays`.
  //
  // День записи — полночь UTC. Разбираем его до проверки: проверять надо
  // тот день, который запишется (ключ из строки как есть пропускал
  // «…T00:00:00+14:00» как следующий день).
  const dateObj = new Date(date);
  if (!isValidDate(dateObj)) {
    return NextResponse.json({ error: "Некорректная дата" }, { status: 400 });
  }
  dateObj.setUTCHours(0, 0, 0, 0);
  const writeCtx = await loadEntryWriteContext(doc);
  const scopeActor = {
    id: session.user.id,
    role: session.user.role,
    isRoot: session.user.isRoot === true,
  };
  {
    const scope = checkEntryScope({
      actor: scopeActor,
      responsibleUserId: doc.responsibleUserId,
      employeeId,
      entryDayKey: toEntryDateKey(dateObj),
      todayKey: writeCtx.todayKey,
      pastDays: writeCtx.pastDays,
    });
    if (!scope.allowed) {
      return NextResponse.json(
        { error: scope.error, code: scope.code },
        { status: 403 }
      );
    }
  }

  // Verify employee belongs to org
  const employee = await db.user.findFirst({
    where: { id: employeeId, organizationId: getActiveOrgId(session) },
    // Должность из справочника — её подставляет reconcileEntryStaffFields.
    include: { jobPosition: { select: { name: true } } },
  });
  if (!employee) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }

  const docDateFrom = new Date(doc.dateFrom);
  docDateFrom.setUTCHours(0, 0, 0, 0);
  const docDateTo = new Date(doc.dateTo);
  docDateTo.setUTCHours(0, 0, 0, 0);

  if (dateObj < docDateFrom || dateObj > docDateTo) {
    return NextResponse.json(
      { error: "Дата записи должна попадать в период документа" },
      { status: 400 }
    );
  }

  // Запреты «прошлый день закрыт» — общие с bulk-роутом (см.
  // journal-entry-write.ts): жёсткий автоматический и опциональный
  // организационный. Оба пишут override в AuditLog.
  const actor: EntryWriteActor = {
    id: session.user.id,
    role: session.user.role,
    isRoot: session.user.isRoot === true,
    name: session.user.name ?? null,
  };
  const decision = checkEntryWrite(writeCtx, actor, dateObj);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: decision.error, code: decision.code },
      { status: 403 }
    );
  }

  // Правка строки по `entryId`. Если она уходит к другому сотруднику или на
  // другой день, меняется и клетка, откуда она уходит, — к ней те же
  // правила: иначе сотрудник забирал к себе на сегодня чужую запись или
  // запись закрытого прошлого дня.
  const editedEntry = entryId
    ? await db.journalDocumentEntry.findFirst({
        where: { id: entryId, documentId },
        select: { data: true, employeeId: true, date: true },
      })
    : null;

  const sensorLocked =
    doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE &&
    (await isColdSensorAutoFillEnabled(doc.organizationId));
  if (sensorLocked) {
    const entryMoved = Boolean(
      editedEntry &&
        (editedEntry.employeeId !== employeeId ||
          editedEntry.date.getTime() !== dateObj.getTime())
    );
    const currentSlotEntry =
      editedEntry ??
      (await db.journalDocumentEntry.findUnique({
        where: {
          documentId_employeeId_date: { documentId, employeeId, date: dateObj },
        },
        select: { data: true },
      }));
    if (
      !isColdSensorEntryMutationAllowed({
        existingData: currentSlotEntry?.data ?? null,
        nextData: data,
        entryMoved,
      })
    ) {
      return NextResponse.json(
        { error: SENSOR_AUTOFILL_LOCKED_MESSAGE, code: SENSOR_AUTOFILL_LOCKED_CODE },
        { status: 403 }
      );
    }
  }
  const overrideDates = decision.isOverride ? [dateObj] : [];
  if (
    editedEntry &&
    (editedEntry.employeeId !== employeeId ||
      editedEntry.date.getTime() !== dateObj.getTime())
  ) {
    const sourceScope = checkEntryScope({
      actor: scopeActor,
      responsibleUserId: doc.responsibleUserId,
      employeeId: editedEntry.employeeId,
      entryDayKey: toEntryDateKey(editedEntry.date),
      todayKey: writeCtx.todayKey,
      pastDays: writeCtx.pastDays,
    });
    if (!sourceScope.allowed) {
      return NextResponse.json(
        { error: sourceScope.error, code: sourceScope.code },
        { status: 403 }
      );
    }
    const sourceDecision = checkEntrySourceWrite(writeCtx, actor, editedEntry.date);
    if (!sourceDecision.allowed) {
      return NextResponse.json(
        { error: sourceDecision.error, code: sourceDecision.code },
        { status: 403 }
      );
    }
    if (sourceDecision.isOverride) overrideDates.push(editedEntry.date);
  }
  if (overrideDates.length > 0) {
    await logPastDayOverride({
      organizationId: doc.organizationId,
      actor,
      documentId,
      employeeId,
      dates: overrideDates,
      templateCode: doc.template?.code ?? null,
    });
  }

  // Гигиена: «Допущен» — только после ответа сотрудника о здоровье за
  // этот день (пожелание РПН). Ответ сверяется с записью в базе.
  {
    const admissionError = await findHygieneAdmissionViolation(db, {
      templateCode: doc.template?.code,
      documentId,
      config: doc.config,
      items: [{ employeeId, date: dateObj, data }],
      previousOverride: editedEntry,
      manualPastDay: (item) =>
        (isManagementRole(session.user.role) || session.user.isRoot === true) &&
        pastDayOpen(writeCtx.pastDays, toEntryDateKey(item.date), writeCtx.todayKey),
    });
    if (admissionError) {
      return NextResponse.json(
        { error: admissionError, code: "admission_needs_health_answer" },
        { status: 409 }
      );
    }
  }

  const nextData = toPrismaJsonValue(reconcileEntryStaffFields(data, employee));
  // Отпечаток записи, какой её загрузила страница: значения, записанные
  // после загрузки (QR, фото), не стираются старой копией.
  const staleBase = readEntryStaleBase(body);

  let entry;
  try {
  if (sensorLocked) {
    // A comment must never write the client's copy of a sensor reading back.
    entry = await db.$transaction(async (tx) => {
      const target = { documentId, employeeId, date: dateObj };
      const current = await tx.journalDocumentEntry.findUniqueOrThrow({
        where: { documentId_employeeId_date: target },
        select: { id: true },
      });
      await tx.$queryRaw`SELECT id FROM "JournalDocumentEntry" WHERE id = ${current.id} FOR UPDATE`;
      const latest = await tx.journalDocumentEntry.findUniqueOrThrow({
        where: { id: current.id },
        select: { data: true },
      });
      return tx.journalDocumentEntry.update({
        where: { id: current.id },
        data: { data: mergeColdSensorCorrections(latest.data, nextData) as Prisma.InputJsonValue },
      });
    });
  } else if (entryId) {
    const [current, occupant] = await Promise.all([
      db.journalDocumentEntry.findUnique({
        where: { id: entryId },
        select: { id: true, documentId: true },
      }),
      db.journalDocumentEntry.findUnique({
        where: {
          documentId_employeeId_date: { documentId, employeeId, date: dateObj },
        },
        select: { id: true },
      }),
    ]);
    const move = decideEntryMove({ documentId, current, occupant });
    if (move.action === "not_found") {
      return NextResponse.json({ error: move.error }, { status: 404 });
    }
    if (move.action === "conflict") {
      return NextResponse.json(
        { error: move.error, code: "entry_slot_taken" },
        { status: 409 }
      );
    }
    const movedEntryId = move.entryId;
    entry = staleBase
      ? await db.$transaction(async (tx) =>
          tx.journalDocumentEntry.update({
            where: { id: movedEntryId },
            data: {
              employeeId,
              date: dateObj,
              data: await mergeEntryDataLocked(tx, { id: movedEntryId }, nextData, staleBase),
            },
          })
        )
      : await db.journalDocumentEntry.update({
          where: { id: movedEntryId },
          data: { employeeId, date: dateObj, data: nextData },
        });
  } else if (staleBase) {
    entry = await db.$transaction(async (tx) => {
      const merged = await mergeEntryDataLocked(
        tx,
        { documentId, employeeId, date: dateObj },
        nextData,
        staleBase
      );
      return tx.journalDocumentEntry.upsert({
        where: { documentId_employeeId_date: { documentId, employeeId, date: dateObj } },
        update: { data: merged },
        create: { documentId, employeeId, date: dateObj, data: merged },
      });
    });
  } else {
    entry = await db.journalDocumentEntry.upsert({
      where: {
        documentId_employeeId_date: {
          documentId,
          employeeId,
          date: dateObj,
        },
      },
      update: { data: nextData },
      create: {
        documentId,
        employeeId,
        date: dateObj,
        data: nextData,
      },
    });
  }
  } catch (error) {
    if (error instanceof StaleCopyConflictError) {
      return (await journalApiErrors(request, session.user)).response("DOCUMENT_CHANGED");
    }
    throw error;
  }

  maybeTriggerColdEquipmentCapaDetection(
    doc.template?.code,
    getActiveOrgId(session)
  );

  // Отклонение температуры в сетке холодильников — основной путь ввода
  // у заведений без датчиков. Раньше эта запись не уведомляла никого.
  // Не ждём отправку: сохранение ячейки не должно тормозить из-за
  // Telegram (обработчик сам глушит свои ошибки).
  if (doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE) {
    void processColdEquipmentEntryDeviations({
      organizationId: doc.organizationId,
      documentId: doc.id,
      documentConfig: doc.config,
      entryData: entry.data,
      source: employee.name,
    });
  }

  return NextResponse.json({ entry });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

  if (!isManagementRole(session.user.role)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const doc = await db.journalDocument.findUnique({
    where: { id: documentId },
    include: { template: { select: { code: true } } },
  });
  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }

  if (doc.status === "closed") {
    return NextResponse.json({ error: "Документ закрыт" }, { status: 400 });
  }

  if (
    doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE &&
    (await isColdSensorAutoFillEnabled(doc.organizationId))
  ) {
    return NextResponse.json(
      { error: SENSOR_AUTOFILL_LOCKED_MESSAGE, code: SENSOR_AUTOFILL_LOCKED_CODE },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | {
        entries?: Array<{ employeeId?: string; date?: string; data?: unknown; baseData?: unknown }>;
        replaceAll?: boolean;
      }
    | null;

  if (!body || !Array.isArray(body.entries)) {
    return NextResponse.json({ error: "entries должны быть массивом" }, { status: 400 });
  }

  // ПОЧЕМУ по умолчанию НЕ «заменить всё»: клиент шлёт только те строки,
  // которые правил. Прежнее поведение удаляло записи, добавленные другим
  // человеком уже после загрузки страницы. Удаление строки — отдельный
  // DELETE. Старую семантику можно запросить явным `replaceAll: true`.
  const replaceAll = body.replaceAll === true;

  const payloadEntries = body.entries;
  const docDateFrom = new Date(doc.dateFrom);
  docDateFrom.setUTCHours(0, 0, 0, 0);
  const docDateTo = new Date(doc.dateTo);
  docDateTo.setUTCHours(0, 0, 0, 0);

  const candidateEmployeeIds = [...new Set(
    payloadEntries
      .map((entry) => (entry?.employeeId ? String(entry.employeeId) : ""))
      .filter(Boolean)
  )];
  const employees = await db.user.findMany({
    where: {
      id: { in: candidateEmployeeIds },
      organizationId: getActiveOrgId(session),
    },
    select: {
      id: true,
      name: true,
      role: true,
      positionTitle: true,
      jobPosition: { select: { name: true } },
    },
  });

  const normalizedEntries: Array<{
    employeeId: string;
    date: Date;
    data: unknown;
    /** Отпечаток записи, какой её загрузила страница (`readEntryStaleBase`). */
    base: ReturnType<typeof readEntryStaleBase>;
  }> = payloadEntries.map((entry) => {
    if (!entry?.employeeId || !entry.date || entry.data === undefined) {
      throw new Error("employeeId, date, data обязательны");
    }

    const dateObj = new Date(entry.date);
    if (!isValidDate(dateObj)) {
      throw new Error("Некорректная дата");
    }
    dateObj.setUTCHours(0, 0, 0, 0);

    if (dateObj < docDateFrom || dateObj > docDateTo) {
      throw new Error("Дата записи должна попадать в период документа");
    }

    const employee = employees.find((item) => item.id === entry.employeeId);

    return {
      employeeId: entry.employeeId,
      date: dateObj,
      data: employee ? reconcileEntryStaffFields(entry.data, employee) : entry.data,
      base: readEntryStaleBase(entry),
    };
  });

  // Автодокумент: пересобрать прошлые дни bulk-запросом тоже нельзя.
  const patchLockCtx = await loadAutomationLockContext(doc);
  const lockedEntry = normalizedEntries.find((entry) =>
    isCellLocked(entry.date, patchLockCtx)
  );
  if (lockedEntry && session.user.isRoot !== true) {
    return NextResponse.json(
      { error: PAST_DAY_LOCKED_MESSAGE, code: "past_day_locked" },
      { status: 403 }
    );
  }
  if (lockedEntry) {
    await logPastDayOverride({
      organizationId: doc.organizationId,
      actor: {
        id: session.user.id,
        role: session.user.role,
        isRoot: session.user.isRoot === true,
        name: session.user.name ?? null,
      },
      documentId,
      employeeId: lockedEntry.employeeId,
      dates: [lockedEntry.date],
      templateCode: doc.template?.code ?? null,
      rule: "journal_automation",
    });
  }

  const uniqueEmployeeIds = [...new Set(normalizedEntries.map((entry) => entry.employeeId))];

  if (employees.length !== uniqueEmployeeIds.length) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }

  // Гигиена: «Допущен» — только после ответа сотрудника о здоровье.
  const admissionError = await findHygieneAdmissionViolation(db, {
    templateCode: doc.template?.code,
    documentId,
    config: doc.config,
    items: normalizedEntries,
  });
  if (admissionError) {
    return NextResponse.json(
      { error: admissionError, code: "admission_needs_health_answer" },
      { status: 409 }
    );
  }

  try {
    const result = await db.$transaction(async (tx) => {
      await Promise.all(
        normalizedEntries.map(async (entry) => {
          // С отпечатком — слияние со значениями, записанными после загрузки.
          const data = entry.base
            ? await mergeEntryDataLocked(
                tx,
                { documentId, employeeId: entry.employeeId, date: entry.date },
                toPrismaJsonValue(entry.data),
                entry.base
              )
            : toPrismaJsonValue(entry.data);
          return tx.journalDocumentEntry.upsert({
            where: {
              documentId_employeeId_date: {
                documentId,
                employeeId: entry.employeeId,
                date: entry.date,
              },
            },
            update: { data },
            create: {
              documentId,
              employeeId: entry.employeeId,
              date: entry.date,
              data,
            },
          });
        })
      );

      if (replaceAll) {
        const staleEntries = await tx.journalDocumentEntry.findMany({
          where: { documentId },
          select: { id: true, employeeId: true, date: true },
        });

        const keepKeys = new Set(
          normalizedEntries.map((entry) => `${entry.employeeId}:${entry.date.toISOString()}`)
        );
        const deleteIds = staleEntries
          .filter((entry) => !keepKeys.has(`${entry.employeeId}:${entry.date.toISOString()}`))
          .map((entry) => entry.id);

        if (deleteIds.length > 0) {
          await tx.journalDocumentEntry.deleteMany({
            where: {
              documentId,
              id: { in: deleteIds },
            },
          });
        }
      }

      return tx.journalDocumentEntry.findMany({
        where: { documentId },
        orderBy: [{ employeeId: "asc" }, { date: "asc" }],
      });
      // Со слиянием на запись — четыре запроса: 5 секунд по умолчанию мало.
    }, { timeout: 30_000 });

    maybeTriggerColdEquipmentCapaDetection(
      doc.template?.code,
      getActiveOrgId(session)
    );

    return NextResponse.json({ entries: result });
  } catch (error) {
    if (error instanceof StaleCopyConflictError) {
      return (await journalApiErrors(request, session.user)).response("DOCUMENT_CHANGED");
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить записи" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

  if (!isManagementRole(session.user.role)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const doc = await db.journalDocument.findUnique({
    where: { id: documentId },
    include: { template: { select: { code: true } } },
  });
  if (!doc || doc.organizationId !== getActiveOrgId(session) || !(await canSeeDocumentPoint(session, doc.buildingId))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }

  if (doc.status === "closed") {
    return NextResponse.json({ error: "Документ закрыт" }, { status: 400 });
  }

  if (
    doc.template?.code === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE &&
    (await isColdSensorAutoFillEnabled(doc.organizationId))
  ) {
    return NextResponse.json(
      { error: SENSOR_AUTOFILL_LOCKED_MESSAGE, code: SENSOR_AUTOFILL_LOCKED_CODE },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as EntryDeleteBody;
  // Одни и те же строки проверяются на закрытые дни и удаляются
  // (`journal-entry-delete.ts`): { ids }, { employeeId, date } или вся
  // строка сотрудника { employeeId }.
  const target = entryDeleteTarget(documentId, body);
  if (!target.ok) {
    return NextResponse.json({ error: target.error }, { status: target.status });
  }

  // Удаление — тоже правка прошлого дня: в автодокументе строку за
  // вчера убрать нельзя, иначе запрет на редактирование обходится
  // «удалить и создать заново».
  const deleteLockCtx = await loadAutomationLockContext(doc);
  if (
    deleteLockCtx.documentAutoFill &&
    deleteLockCtx.automationEnabled &&
    session.user.isRoot !== true
  ) {
    const candidates = await db.journalDocumentEntry.findMany({
      where: target.where,
      select: { date: true },
    });
    if (candidates.some((entry) => isCellLocked(entry.date, deleteLockCtx))) {
      return NextResponse.json(
        { error: PAST_DAY_LOCKED_MESSAGE, code: "past_day_locked" },
        { status: 403 }
      );
    }
  }

  const result = await db.journalDocumentEntry.deleteMany({ where: target.where });
  return NextResponse.json({ deleted: result.count });
}
