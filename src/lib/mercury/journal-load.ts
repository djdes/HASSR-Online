/**
 * Загрузка ВСД из Меркурия прямо в журнал приёмки (спека
 * mercury-journal-load-2026-12-04). Чистый модуль: его видят и сервер, и
 * окно загрузки в браузере.
 *
 *   • ВСД → накладные: один ВСД — одна позиция; позиции одной ТТН от
 *     одного поставщика в один день — одна накладная, как её привёз
 *     водитель.
 *   • Правило «можно загрузить»: ВСД ещё не в журнале. Строку, которую
 *     удалили из этого документа, можно внести заново.
 *   • ВСД + проверка → строка ИМЕННО того журнала, где нажали «Внести»:
 *     сырьё и продукция ведут разные колонки.
 *   • Строка → данные гашения: в Меркурий уходит ровно то, что записано
 *     в журнале.
 */
import {
  RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE,
  createAcceptanceRow,
  type AcceptanceRow,
} from "@/lib/acceptance-document";

import type { VetDocument } from "./types";
import { applyPhysicalCheck, buildAccompanyingDocs, buildBatchInfo, vsdToAcceptanceRow } from "./vsd-to-acceptance-row";

/** Статусы, из которых ВСД можно внести в журнал (ещё не гасили). */
export const LOADABLE_VSD_STATUSES = ["new", "acknowledged", "process_failed"] as const;

/** Поля `MercuryVetDocument`, нужные загрузке. */
export type VetDocumentRecord = {
  id: string;
  uuid: string;
  number: string | null;
  docType: string | null;
  remoteStatus: string;
  localStatus: string;
  issueDate: Date | null;
  deliveryDate: Date | null;
  processingDueAt: Date | null;
  consignorName: string | null;
  consignorInn: string | null;
  manufacturerName: string | null;
  productName: string | null;
  productType: string | null;
  volume: number | null;
  unit: string | null;
  batchNumber: string | null;
  productionDate: Date | null;
  expiryDate: Date | null;
  transportInfo: string | null;
  accompanyingDocs: string | null;
  raw: unknown;
};

/** ВСД в окне загрузки (JSON: даты — `YYYY-MM-DD`, срок гашения — ISO). */
export type LoaderVsd = {
  id: string;
  uuid: string;
  number: string | null;
  productName: string | null;
  volume: number | null;
  unit: string | null;
  batchNumber: string | null;
  productionDate: string | null;
  expiryDate: string | null;
  deliveryDate: string | null;
  issueDate: string | null;
  consignorName: string | null;
  consignorInn: string | null;
  manufacturerName: string | null;
  accompanyingDocs: string | null;
  transportInfo: string | null;
  processingDueAt: string | null;
  localStatus: string;
};

export type Waybill = {
  key: string;
  consignorName: string | null;
  waybillNumber: string | null;
  deliveryDate: string | null;
  /** Срок гашения хотя бы одной позиции прошёл. */
  overdue: boolean;
  items: LoaderVsd[];
};

/**
 * Проверка при приёмке одной позиции. Транспорт, документы, дата и время —
 * общие для накладной, окно копирует их в каждую позицию.
 */
export type LoadItemCheck = {
  decision: "accept" | "reject";
  transportOk: boolean;
  documentsOk: boolean;
  packagingOk: boolean;
  organolepticOk: boolean;
  /** `YYYY-MM-DD`; нет — дата поставки из ВСД. */
  deliveryDate?: string;
  deliveryHour?: string;
  deliveryMinute?: string;
  productTemperature?: string;
  /** Причина отказа — она же корректирующие действия. */
  reason?: string;
};

/** Поля формы строки, которые подставляет «Заполнить из Меркурия». */
export type VsdFormFill = {
  vetDocumentId: string;
  number: string | null;
  deliveryDate: string;
  productName: string;
  manufacturer: string;
  supplier: string;
  manufacturerSupplier: string;
  accompanyingDocs: string;
  batchInfo: string;
  expiryDate: string;
};

/** Что уходит в Меркурий при гашении — из строки журнала. */
export type ConsignmentCheck = {
  decision: "ACCEPT" | "REJECT";
  transportConditionOk: boolean;
  packagingOk: boolean;
  documentsOk: boolean;
  productTemperature: string | null;
  discrepancyReason: string | null;
};

function dayKey(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function loaderVsdFromRecord(record: VetDocumentRecord): LoaderVsd {
  return {
    id: record.id,
    uuid: record.uuid,
    number: record.number,
    productName: record.productName,
    volume: record.volume,
    unit: record.unit,
    batchNumber: record.batchNumber,
    productionDate: dayKey(record.productionDate),
    expiryDate: dayKey(record.expiryDate),
    deliveryDate: dayKey(record.deliveryDate),
    issueDate: dayKey(record.issueDate),
    consignorName: record.consignorName,
    consignorInn: record.consignorInn,
    manufacturerName: record.manufacturerName,
    accompanyingDocs: record.accompanyingDocs,
    transportInfo: record.transportInfo,
    processingDueAt: record.processingDueAt?.toISOString() ?? null,
    localStatus: record.localStatus,
  };
}

/** Запись базы → доменный ВСД (для строки журнала и команды гашения). */
export function vetDocumentFromRecord(record: VetDocumentRecord, enterpriseGuid: string | null): VetDocument {
  return {
    uuid: record.uuid,
    number: record.number,
    docType: (record.docType as VetDocument["docType"]) ?? "UNKNOWN",
    status: (record.remoteStatus as VetDocument["status"]) ?? "UNKNOWN",
    issueDate: dayKey(record.issueDate),
    deliveryDate: dayKey(record.deliveryDate),
    consigneeEnterpriseGuid: enterpriseGuid,
    consignorEnterpriseGuid: null,
    consignorName: record.consignorName,
    consignorInn: record.consignorInn,
    manufacturerName: record.manufacturerName,
    productName: record.productName,
    productType: record.productType,
    volume: record.volume,
    unit: record.unit,
    batchNumber: record.batchNumber,
    productionDate: dayKey(record.productionDate),
    expiryDate: dayKey(record.expiryDate),
    transportInfo: record.transportInfo,
    accompanyingDocs: record.accompanyingDocs,
    raw: record.raw,
  };
}

function loaderAsVetDocument(vsd: LoaderVsd): VetDocument {
  return {
    uuid: vsd.uuid,
    number: vsd.number,
    docType: "UNKNOWN",
    status: "UNKNOWN",
    issueDate: vsd.issueDate,
    deliveryDate: vsd.deliveryDate,
    consignorName: vsd.consignorName,
    consignorInn: vsd.consignorInn,
    manufacturerName: vsd.manufacturerName,
    productName: vsd.productName,
    volume: vsd.volume,
    unit: vsd.unit,
    batchNumber: vsd.batchNumber,
    productionDate: vsd.productionDate,
    expiryDate: vsd.expiryDate,
    transportInfo: vsd.transportInfo,
    accompanyingDocs: vsd.accompanyingDocs,
    raw: null,
  };
}

export function isLoadableIntoDocument(
  vsd: { localStatus: string; journalDocumentId: string | null; journalRowId: string | null },
  document: { id: string; rowIds: ReadonlySet<string> },
): boolean {
  if (!(LOADABLE_VSD_STATUSES as readonly string[]).includes(vsd.localStatus)) return false;
  if (!vsd.journalRowId) return true;
  return vsd.journalDocumentId === document.id && !document.rowIds.has(vsd.journalRowId);
}

/**
 * Номер накладной из документов ВСД: «ТТН №260908-1», а в разобранном
 * ответе Ветис — «<код типа> <номер> <дата>» (`xml/parse.ts`).
 */
export function waybillNumber(docs: string | null | undefined): string | null {
  const text = (docs ?? "").trim();
  if (!text) return null;
  // A label may repeat («ТТН ТТН №…»: the supplier typed it into the number too); a label glued
  // to more letters, digits or a dash («ТН-5») is part of the number, not a label.
  const labelled = /(?:^|[\s;,(])(?:(?:ТТН|ТН|УПД|ТОРГ-12|накладная)(?![а-яёa-z\d-])\s*№?\s*)+([^\s;,]+)/i.exec(text);
  if (labelled) return labelled[1];
  const first = text.split(";")[0].trim();
  const coded = /^\d{1,2}\s+(?:№\s*)?([^\s;,]+)/.exec(first);
  // «<code> <date>» with no number: the date is not a waybill number.
  if (coded) return /^\d{4}-\d{2}-\d{2}$/.test(coded[1]) ? null : coded[1];
  return first || null;
}

export function groupIntoWaybills(vsds: readonly LoaderVsd[], now: Date): Waybill[] {
  const groups = new Map<string, Waybill>();
  for (const vsd of vsds) {
    const number = waybillNumber(vsd.accompanyingDocs);
    const date = vsd.deliveryDate ?? vsd.issueDate ?? null;
    const supplier = (vsd.consignorInn || vsd.consignorName || "").trim();
    const key = [supplier, number ?? "", date ?? ""].join("|");
    let group = groups.get(key);
    if (!group) {
      group = { key, consignorName: vsd.consignorName, waybillNumber: number, deliveryDate: date, overdue: false, items: [] };
      groups.set(key, group);
    }
    group.items.push(vsd);
    if (vsd.processingDueAt && Date.parse(vsd.processingDueAt) < now.getTime()) group.overdue = true;
  }
  return [...groups.values()].sort(
    (a, b) =>
      (b.deliveryDate ?? "").localeCompare(a.deliveryDate ?? "") ||
      (a.consignorName ?? "").localeCompare(b.consignorName ?? "", "ru"),
  );
}

/**
 * Строка журнала из ВСД и проверки человека. Сырьё ведёт колонки
 * производителя, поставщика и трёх оценок, а документы и партию пишет в
 * примечание; продукция — 11 колонок эталона.
 */
export function journalRowFromVsd(input: {
  templateCode: string;
  vsd: VetDocument;
  check: LoadItemCheck;
  responsibleTitle: string;
  responsibleUserId: string;
  responsibleName?: string;
}): AcceptanceRow {
  const base = vsdToAcceptanceRow({
    vsd: input.vsd,
    responsibleTitle: input.responsibleTitle,
    responsibleUserId: input.responsibleUserId,
  });
  const reason = (input.check.reason ?? "").trim();
  const note =
    input.templateCode === RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE
      ? [base.accompanyingDocs, base.batchInfo, reason].filter(Boolean).join("; ")
      : reason;
  const row = applyPhysicalCheck(base, {
    deliveryHour: input.check.deliveryHour,
    deliveryMinute: input.check.deliveryMinute,
    transportConditionOk: input.check.transportOk,
    packagingOk: input.check.packagingOk,
    organolepticOk: input.check.organolepticOk,
    documentsOk: input.check.documentsOk,
    productTemperature: input.check.productTemperature?.trim() || undefined,
    decision: input.check.decision,
    correctiveActions: reason,
    note,
  });
  return {
    ...row,
    ...(input.check.deliveryDate ? { deliveryDate: input.check.deliveryDate } : {}),
    ...(input.responsibleName ? { responsibleName: input.responsibleName } : {}),
  };
}

/** Данные ВСД для формы строки («Заполнить из Меркурия»). */
export function vsdFormFill(vsd: LoaderVsd): VsdFormFill {
  const row = vsdToAcceptanceRow({ vsd: loaderAsVetDocument(vsd) });
  return {
    vetDocumentId: vsd.id,
    number: vsd.number,
    deliveryDate: row.deliveryDate,
    productName: row.productName,
    manufacturer: row.manufacturer,
    supplier: row.supplier,
    manufacturerSupplier: row.manufacturerSupplier,
    accompanyingDocs: row.accompanyingDocs,
    batchInfo: row.batchInfo,
    expiryDate: row.expiryDate,
  };
}

const SERVER_OWNED_KEYS = [
  "id",
  "batchId",
  "batchCode",
  "supplyDocumentId",
  "supplyDocumentLine",
  "mercuryVsdUuid",
  "mercuryVsdNumber",
] as const;

/**
 * Строка из формы, заполненной по ВСД: правки человека остаются, а id,
 * партию и ключи ВСД выдаёт сервер.
 */
export function attachVsdToRow(clientRow: unknown, vsd: VetDocument): AcceptanceRow {
  const source: Record<string, unknown> =
    clientRow && typeof clientRow === "object" && !Array.isArray(clientRow)
      ? { ...(clientRow as Record<string, unknown>) }
      : {};
  for (const key of SERVER_OWNED_KEYS) delete source[key];
  const row = createAcceptanceRow(source as Partial<AcceptanceRow>);
  return { ...row, mercuryVsdUuid: vsd.uuid, mercuryVsdNumber: vsd.number ?? "" };
}

/**
 * Причина отказа — слова человека: «Корректирующие действия», а в строке
 * сырья, где этой колонки нет, — «Примечание». Документы и партию, которые
 * туда подставил Меркурий (окно загрузки, «Заполнить из Меркурия»), причиной
 * не считаем: `createAcceptanceRow` копирует примечание в корректирующие
 * действия, если их нет в строке, поэтому чистим любое из двух.
 */
function writtenReason(row: AcceptanceRow, vsd: VetDocument): string {
  const source = row.correctiveActions || row.note;
  let text = source;
  for (const filled of [buildAccompanyingDocs(vsd), buildBatchInfo(vsd)]) {
    if (filled) text = text.replace(filled, "");
  }
  if (text === source) return text.trim();
  return text
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("; ");
}

/** `vsd` — ВСД этой строки: его документы и партия в примечании причиной не считаются. */
export function rowToConsignmentCheck(row: AcceptanceRow, vsd: VetDocument): ConsignmentCheck {
  const anyIssue =
    row.transportCondition === "unsatisfactory" ||
    row.packagingCompliance === "non_compliant" ||
    row.organolepticResult === "unsatisfactory";
  const decision: ConsignmentCheck["decision"] =
    row.acceptanceDecision === "reject"
      ? "REJECT"
      : row.acceptanceDecision === "accept"
        ? "ACCEPT"
        : anyIssue
          ? "REJECT"
          : "ACCEPT";
  const reason = writtenReason(row, vsd);
  return {
    decision,
    transportConditionOk: row.transportCondition !== "unsatisfactory",
    packagingOk: row.packagingCompliance !== "non_compliant",
    documentsOk: !/^\s*не\s+соответ/i.test(row.documentCompliance ?? ""),
    productTemperature: row.productTemperature?.trim() || null,
    discrepancyReason: decision === "ACCEPT" ? null : reason || null,
  };
}
