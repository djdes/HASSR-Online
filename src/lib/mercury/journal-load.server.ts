/**
 * Загрузка ВСД в журнал приёмки — сервер (спека mercury-journal-load-2026-12-04).
 *
 * Все записи «ВСД → строка журнала» идут через `loadVetDocumentsIntoJournal`:
 * окно загрузки в журнале, «Заполнить из Меркурия» в окне строки и «Оформить
 * приёмку» на «Входящих ВСД» (`process-incoming.ts`). Порядок тот же, что
 * описан там (П-15): сначала СВОЙ документ — строка журнала, затем команда
 * гашения в очередь; всё в одной транзакции под блокировкой документа.
 *
 * Защита от дубля — захват ВСД условием: строка привязывается, только если
 * ВСД всё ещё в «загружаемом» статусе и у него та же строка, что мы
 * прочитали. Второй такой же запрос (двойной клик, вторая вкладка, второй
 * человек) не находит ВСД свободным и откатывает всю свою транзакцию.
 */
import { randomUUID } from "node:crypto";

import type { Prisma } from "@prisma/client";

import {
  acceptanceRowToBatchDraft,
  createAcceptanceRow,
  isAcceptanceDocumentTemplate,
  normalizeAcceptanceDocumentConfig,
  type AcceptanceRow,
} from "@/lib/acceptance-document";
import { logAudit } from "@/lib/audit";
import { buildingWhere } from "@/lib/building-scope";
import { db } from "@/lib/db";
import { withDocumentConfigLock } from "@/lib/document-config-lock";
import { generateBatchKey } from "@/lib/journal-traceability";

import {
  LOADABLE_VSD_STATUSES,
  attachVsdToRow,
  isLoadableIntoDocument,
  journalRowFromVsd,
  loaderVsdFromRecord,
  rowToConsignmentCheck,
  vetDocumentFromRecord,
  type LoadItemCheck,
  type LoaderVsd,
} from "./journal-load";
import { enqueueEnterpriseSync, runMercuryOutbox } from "./sync";
import type { ConsignmentDecision } from "./types";

export const VET_DOCUMENT_RECORD_SELECT = {
  id: true,
  uuid: true,
  number: true,
  docType: true,
  remoteStatus: true,
  localStatus: true,
  issueDate: true,
  deliveryDate: true,
  processingDueAt: true,
  consignorName: true,
  consignorInn: true,
  manufacturerName: true,
  productName: true,
  productType: true,
  volume: true,
  unit: true,
  batchNumber: true,
  productionDate: true,
  expiryDate: true,
  transportInfo: true,
  accompanyingDocs: true,
  raw: true,
} as const satisfies Prisma.MercuryVetDocumentSelect;

export type JournalLoadErrorCode =
  | "not_found"
  | "already_loaded"
  | "reason_required"
  | "document_closed"
  | "not_acceptance_journal"
  | "not_connected"
  | "row_missing"
  | "withdraw_off";

/** Отказ загрузки: `code` переводит окно, `message` — для журнала сервера и старых экранов. */
export class JournalLoadError extends Error {
  constructor(
    readonly code: JournalLoadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "JournalLoadError";
  }
}

export function journalLoadErrorStatus(code: JournalLoadErrorCode): 400 | 404 | 409 {
  if (code === "not_found") return 404;
  if (code === "reason_required" || code === "not_acceptance_journal") return 400;
  return 409;
}

/** Ключи состояния гашения: ВСД ещё не гасили. */
const AWAITING_WITHDRAW_STATUSES = ["acknowledged", "process_failed"];

function configRecord(config: unknown): Record<string, unknown> {
  return config && typeof config === "object" && !Array.isArray(config) ? (config as Record<string, unknown>) : {};
}

/** Строки как они лежат в базе: без нормализации, чтобы не трогать чужие строки. */
function storedRows(config: unknown): unknown[] {
  const rows = configRecord(config).rows;
  return Array.isArray(rows) ? rows : [];
}

function storedRowIds(config: unknown): Set<string> {
  const ids = new Set<string>();
  for (const row of storedRows(config)) {
    const id = row && typeof row === "object" ? (row as { id?: unknown }).id : null;
    if (typeof id === "string" && id) ids.add(id);
  }
  return ids;
}

function mergeList(list: readonly string[], added: readonly string[]): string[] {
  return [...new Set([...list, ...added.map((item) => item.trim()).filter(Boolean)])];
}

function vsdLabel(vsd: { number: string | null; uuid: string }): string {
  return vsd.number ? `№ ${vsd.number}` : vsd.uuid.slice(0, 8);
}

/** ВСД, которые можно внести в этот документ (правило — `isLoadableIntoDocument`). */
export async function listLoadableVetDocuments(input: {
  organizationId: string;
  document: { id: string; buildingId: string | null; config: unknown };
}): Promise<LoaderVsd[]> {
  const records = await db.mercuryVetDocument.findMany({
    where: {
      organizationId: input.organizationId,
      localStatus: { in: [...LOADABLE_VSD_STATUSES] },
      AND: [
        buildingWhere(input.document.buildingId),
        { OR: [{ journalRowId: null }, { journalDocumentId: input.document.id }] },
      ],
    },
    orderBy: [{ deliveryDate: "desc" }, { firstSeenAt: "desc" }],
    take: 200,
    select: { ...VET_DOCUMENT_RECORD_SELECT, journalDocumentId: true, journalRowId: true },
  });
  const rowIds = storedRowIds(input.document.config);
  return records
    .filter((record) => isLoadableIntoDocument(record, { id: input.document.id, rowIds }))
    .map(loaderVsdFromRecord);
}

export type LoadItem = {
  vetDocumentId: string;
  /** Окно загрузки: проверка при приёмке — строку собирает сервер. */
  check?: LoadItemCheck;
  /** Окно строки: строка, которую собрал и поправил человек. */
  row?: unknown;
  /** «Входящие ВСД»: решение для Меркурия как его ввели там (частичная приёмка, объём). */
  command?: { decision: ConsignmentDecision; actualVolume: number | null; discrepancyReason: string | null };
};

export type LoadOutcome = {
  journalDocumentId: string;
  loaded: Array<{ vetDocumentId: string; rowId: string; batchId: string; batchKey: string }>;
  /** Сколько команд гашения поставлено в очередь. */
  queued: number;
};

async function uniqueBatchKey(tx: Prisma.TransactionClient, organizationId: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateBatchKey(organizationId);
    const taken = await tx.batch.findFirst({ where: { organizationId, code }, select: { id: true } });
    if (!taken) return code;
  }
  return `${generateBatchKey(organizationId)}-${randomUUID().slice(0, 4).toUpperCase()}`;
}

function dateFromKey(key: string): Date | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? new Date(`${key}T00:00:00.000Z`) : null;
}

/**
 * Записать ВСД строками в журнал приёмки `documentId`. `withdraw` уже решён
 * вызывающим (руководство и режим гашения не «Только читать»).
 */
export async function loadVetDocumentsIntoJournal(input: {
  organizationId: string;
  documentId: string;
  actor: { id: string; name: string | null };
  items: readonly LoadItem[];
  withdraw: boolean;
}): Promise<LoadOutcome> {
  const ids = input.items.map((item) => item.vetDocumentId);
  if (new Set(ids).size !== ids.length) {
    throw new JournalLoadError("already_loaded", "ВСД повторяется в запросе");
  }
  const integration = await db.mercuryIntegration.findUnique({
    where: { organizationId: input.organizationId },
    select: { initiatorLogin: true },
  });
  if (!integration) throw new JournalLoadError("not_connected", "Меркурий не подключён");

  const outcome = await withDocumentConfigLock(input.documentId, async (doc, tx) => {
    if (doc.organizationId !== input.organizationId) throw new JournalLoadError("not_found", "Журнал не найден");
    if (!isAcceptanceDocumentTemplate(doc.templateCode)) {
      throw new JournalLoadError("not_acceptance_journal", "Это не журнал приёмки");
    }
    if (doc.status !== "active") throw new JournalLoadError("document_closed", "Журнал закрыт");

    const record = configRecord(doc.config);
    const rowIds = storedRowIds(record);
    const config = normalizeAcceptanceDocumentConfig(record);
    const responsibleUserId = config.defaultResponsibleUserId || input.actor.id;
    const responsibleTitle = config.defaultResponsibleTitle ?? "";
    const responsibleName = responsibleUserId === input.actor.id ? input.actor.name ?? undefined : undefined;

    // Перечитываем ВСД внутри транзакции: точка документа и общие.
    const records = await tx.mercuryVetDocument.findMany({
      where: { id: { in: ids }, organizationId: input.organizationId, ...buildingWhere(doc.buildingId) },
      select: {
        ...VET_DOCUMENT_RECORD_SELECT,
        journalDocumentId: true,
        journalRowId: true,
        buildingId: true,
        integrationId: true,
        enterprise: { select: { enterpriseGuid: true } },
      },
    });
    const byId = new Map(records.map((vsd) => [vsd.id, vsd] as const));

    const rows: AcceptanceRow[] = [];
    const loaded: LoadOutcome["loaded"] = [];
    let queued = 0;
    for (const item of input.items) {
      const vsd = byId.get(item.vetDocumentId);
      if (!vsd) throw new JournalLoadError("not_found", "ВСД не найден");
      if (!isLoadableIntoDocument(vsd, { id: doc.id, rowIds })) {
        throw new JournalLoadError("already_loaded", `ВСД ${vsdLabel(vsd)} уже внесён в журнал`);
      }
      const vetDocument = vetDocumentFromRecord(vsd, vsd.enterprise?.enterpriseGuid ?? null);
      let row =
        item.row !== undefined
          ? attachVsdToRow(item.row, vetDocument)
          : journalRowFromVsd({
              templateCode: doc.templateCode,
              vsd: vetDocument,
              check: item.check ?? { decision: "accept", transportOk: true, documentsOk: true, packagingOk: true, organolepticOk: true },
              responsibleTitle,
              responsibleUserId,
              responsibleName,
            });
      const check = rowToConsignmentCheck(row, vetDocument);
      const decision = item.command?.decision ?? check.decision;
      const reason = item.command?.discrepancyReason?.trim() || check.discrepancyReason;
      if (decision !== "ACCEPT" && !reason) {
        throw new JournalLoadError("reason_required", "Укажите причину отказа");
      }

      // Захват: ВСД свободен ровно в том состоянии, в каком мы его прочитали.
      const claimed = await tx.mercuryVetDocument.updateMany({
        where: {
          id: vsd.id,
          organizationId: input.organizationId,
          localStatus: { in: [...LOADABLE_VSD_STATUSES] },
          journalRowId: vsd.journalRowId,
        },
        data: { journalDocumentId: doc.id, journalRowId: row.id },
      });
      if (claimed.count !== 1) {
        throw new JournalLoadError("already_loaded", `ВСД ${vsdLabel(vsd)} уже внесён в журнал`);
      }

      // Партия — в той же транзакции и сразу со ссылкой из строки: второй
      // «Создать партию» по строке не будет (`canCreateBatchFromAcceptanceRow`).
      const batchKey = await uniqueBatchKey(tx, input.organizationId);
      const draft = acceptanceRowToBatchDraft(row);
      const batch = await tx.batch.create({
        data: {
          organizationId: input.organizationId,
          buildingId: doc.buildingId,
          code: batchKey,
          productName: row.productName || "Без названия",
          supplier: row.supplier || row.manufacturerSupplier || null,
          // В схеме quantity обязателен: ВСД без объёма не роняет приёмку.
          quantity: vsd.volume ?? 0,
          unit: vsd.unit ?? "kg",
          receivedAt: dateFromKey(row.deliveryDate) ?? vsd.deliveryDate ?? new Date(),
          expiryDate: vsd.expiryDate ?? null,
          status: decision === "ACCEPT" ? "received" : "rejected",
          sourceEntryId: doc.id,
          notes: draft.notes,
          createdById: input.actor.id,
        },
        select: { id: true },
      });
      row = { ...row, batchId: batch.id, batchCode: batchKey };

      await tx.mercuryVetDocument.update({
        where: { id: vsd.id },
        data: {
          localStatus: input.withdraw ? "processing" : "acknowledged",
          // ВСД без точки становится ВСД точки журнала, куда его внесли.
          buildingId: vsd.buildingId ?? doc.buildingId,
          batchKey,
          batchId: batch.id,
          processedById: input.actor.id,
          processDecision: decision,
          processError: null,
        },
      });

      if (input.withdraw) {
        await tx.mercuryOutbox.create({
          data: {
            integrationId: vsd.integrationId,
            organizationId: input.organizationId,
            idempotencyKey: randomUUID(),
            action: "processIncomingConsignment",
            isCommand: true,
            vetDocumentId: vsd.id,
            payload: {
              vetDocumentUuid: vsd.uuid,
              enterpriseGuid: vsd.enterprise?.enterpriseGuid ?? "",
              initiatorLogin: integration.initiatorLogin,
              decision,
              actualVolume: item.command?.actualVolume ?? null,
              unit: vsd.unit,
              transportConditionOk: check.transportConditionOk,
              packagingOk: check.packagingOk,
              documentsOk: check.documentsOk,
              productTemperature: check.productTemperature,
              discrepancyReason: decision === "ACCEPT" ? null : reason,
              // Ключ идемпотентности на нашей стороне.
              clientKey: randomUUID(),
            },
          },
        });
        queued += 1;
      }

      rows.push(row);
      loaded.push({ vetDocumentId: vsd.id, rowId: row.id, batchId: batch.id, batchKey });
    }

    const nextConfig = {
      ...record,
      rows: [...storedRows(record), ...rows],
      // Справочники документа: в следующий раз поставщик и продукт уже в подсказках.
      products: mergeList(config.products, rows.map((row) => row.productName)),
      manufacturers: mergeList(config.manufacturers, rows.map((row) => row.manufacturer)),
      suppliers: mergeList(config.suppliers, rows.map((row) => row.supplier)),
    };
    return { config: nextConfig as Prisma.InputJsonValue, result: { loaded, queued } };
  });
  if (!outcome) throw new JournalLoadError("not_found", "Журнал не найден");

  for (const entry of outcome.loaded) {
    await logAudit({
      organizationId: input.organizationId,
      userId: input.actor.id,
      userName: input.actor.name ?? undefined,
      action: input.withdraw ? "mercury.process" : "mercury.acknowledge",
      entity: "MercuryVetDocument",
      entityId: entry.vetDocumentId,
      details: { journalDocumentId: input.documentId, journalRowId: entry.rowId, batchKey: entry.batchKey },
    });
  }

  return { journalDocumentId: input.documentId, ...outcome };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const OPEN_READ_WHERE: Prisma.MercuryOutboxWhereInput = { isCommand: false, status: { in: ["pending", "submitted"] } };

/**
 * «Обновить» в окне загрузки: спросить Меркурий сейчас, не дожидаясь крона.
 * Ставит чтения по включённым площадкам точки (и общим), кроме тех, по
 * которым чтение уже в очереди, и сразу прогоняет чтения этой интеграции.
 * Команды гашения не трогает — их ведёт крон под своей блокировкой.
 */
export async function refreshMercuryForPoint(input: {
  organizationId: string;
  buildingId: string | null;
  deadlineMs?: number;
  passDelayMs?: number;
}): Promise<{ done: boolean; lastSyncAt: string | null; lastSyncError: string | null }> {
  const deadline = Date.now() + (input.deadlineMs ?? 12_000);
  const passDelay = input.passDelayMs ?? 1_500;
  const integration = await db.mercuryIntegration.findUnique({
    where: { organizationId: input.organizationId },
    include: {
      enterprises: {
        where: { enabled: true, ...buildingWhere(input.buildingId) },
        select: { id: true, enterpriseGuid: true },
      },
    },
  });
  if (!integration?.enabled) throw new JournalLoadError("not_connected", "Меркурий не подключён");

  const open = await db.mercuryOutbox.findMany({
    where: { integrationId: integration.id, ...OPEN_READ_WHERE },
    select: { payload: true },
  });
  const busy = new Set(
    open
      .map((row) => (row.payload && typeof row.payload === "object" ? (row.payload as { enterpriseId?: unknown }).enterpriseId : null))
      .filter((id): id is string => typeof id === "string"),
  );
  for (const enterprise of integration.enterprises) {
    if (busy.has(enterprise.id)) continue;
    await enqueueEnterpriseSync({ integration, enterprise });
  }

  let done = false;
  for (;;) {
    await runMercuryOutbox({ integrationId: integration.id, readsOnly: true, limit: 20 });
    const left = await db.mercuryOutbox.count({ where: { integrationId: integration.id, ...OPEN_READ_WHERE } });
    if (left === 0) {
      done = true;
      break;
    }
    if (Date.now() + passDelay > deadline) break;
    await sleep(passDelay);
  }

  const fresh = await db.mercuryIntegration.findUnique({
    where: { id: integration.id },
    select: { lastSyncAt: true, lastSyncError: true },
  });
  return {
    done,
    lastSyncAt: fresh?.lastSyncAt?.toISOString() ?? null,
    lastSyncError: fresh?.lastSyncError ?? null,
  };
}

/**
 * «Погасить в Меркурии» на «Входящих ВСД»: ВСД уже в журнале, но ещё не
 * погашен (внёс сотрудник или гашение не прошло). Данные гашения — из
 * строки журнала. Строку удалили — ВСД возвращается в «новые».
 */
export async function withdrawJournalVetDocument(input: {
  organizationId: string;
  vetDocumentId: string;
  actor: { id: string; name: string | null };
}): Promise<{ queued: true }> {
  const vsd = await db.mercuryVetDocument.findFirst({
    where: { id: input.vetDocumentId, organizationId: input.organizationId },
    select: {
      ...VET_DOCUMENT_RECORD_SELECT,
      journalDocumentId: true,
      journalRowId: true,
      integrationId: true,
      enterprise: { select: { enterpriseGuid: true } },
      integration: { select: { initiatorLogin: true } },
    },
  });
  if (!vsd || !vsd.journalRowId || !vsd.journalDocumentId || !AWAITING_WITHDRAW_STATUSES.includes(vsd.localStatus)) {
    throw new JournalLoadError("not_found", "ВСД не ждёт гашения");
  }
  const doc = await db.journalDocument.findFirst({
    where: { id: vsd.journalDocumentId, organizationId: input.organizationId },
    select: { config: true },
  });
  const stored = storedRows(doc?.config).find(
    (row) => row && typeof row === "object" && (row as { id?: unknown }).id === vsd.journalRowId,
  );
  if (!stored) {
    await db.mercuryVetDocument.updateMany({
      where: { id: vsd.id, journalRowId: vsd.journalRowId, localStatus: { in: AWAITING_WITHDRAW_STATUSES } },
      data: { localStatus: "new", journalDocumentId: null, journalRowId: null, processDecision: null, processError: null },
    });
    throw new JournalLoadError("row_missing", "Строки этого ВСД в журнале нет — он снова среди новых");
  }

  const check = rowToConsignmentCheck(
    createAcceptanceRow(stored as Partial<AcceptanceRow>),
    vetDocumentFromRecord(vsd, vsd.enterprise?.enterpriseGuid ?? null),
  );
  if (check.decision !== "ACCEPT" && !check.discrepancyReason) {
    throw new JournalLoadError("reason_required", "В строке журнала нет причины отказа");
  }

  await db.$transaction(async (tx) => {
    const claimed = await tx.mercuryVetDocument.updateMany({
      where: { id: vsd.id, journalRowId: vsd.journalRowId, localStatus: { in: AWAITING_WITHDRAW_STATUSES } },
      data: { localStatus: "processing", processDecision: check.decision, processError: null, processedById: input.actor.id },
    });
    if (claimed.count !== 1) throw new JournalLoadError("already_loaded", "ВСД уже гасится");
    await tx.mercuryOutbox.create({
      data: {
        integrationId: vsd.integrationId,
        organizationId: input.organizationId,
        idempotencyKey: randomUUID(),
        action: "processIncomingConsignment",
        isCommand: true,
        vetDocumentId: vsd.id,
        payload: {
          vetDocumentUuid: vsd.uuid,
          enterpriseGuid: vsd.enterprise?.enterpriseGuid ?? "",
          initiatorLogin: vsd.integration.initiatorLogin,
          decision: check.decision,
          actualVolume: null,
          unit: vsd.unit,
          transportConditionOk: check.transportConditionOk,
          packagingOk: check.packagingOk,
          documentsOk: check.documentsOk,
          productTemperature: check.productTemperature,
          discrepancyReason: check.discrepancyReason,
          clientKey: randomUUID(),
        },
      },
    });
  });

  await logAudit({
    organizationId: input.organizationId,
    userId: input.actor.id,
    userName: input.actor.name ?? undefined,
    action: "mercury.process",
    entity: "MercuryVetDocument",
    entityId: vsd.id,
    details: { uuid: vsd.uuid, number: vsd.number, decision: check.decision, journalDocumentId: vsd.journalDocumentId },
  });
  return { queued: true };
}
