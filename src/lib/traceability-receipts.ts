import { parseAcceptanceQuantity } from "@/lib/acceptance-document";
import { suggestSearchKey } from "@/lib/suggest-rank";

/**
 * Поступления сырья для «Журнала прослеживаемости продукции»
 * (spec traceability-receipts-2026-12-11).
 *
 * Раньше выбор сырья показывал только складские партии (`Batch`), а партия
 * заводится лишь по кнопке «Создать партию» в строке приёмки — у
 * большинства организаций список был пуст. Теперь источник — то, что
 * действительно вписывают: строки журналов приёмки и входного контроля,
 * плюс складские партии. Модуль чистый (без БД), его читает и клиент.
 */

/** Журналы, строки которых — поступления сырья и продукции. */
export const TRACEABILITY_RECEIPT_JOURNAL_CODES = [
  "incoming_control",
  "incoming_raw_materials_control",
  "acceptance",
] as const;

/** За сколько дней берём строки приёмки. */
export const TRACEABILITY_RECEIPT_DAYS = 180;
/** Сколько поступлений отдаём в окно выбора. */
export const TRACEABILITY_RECEIPT_LIMIT = 300;

export type TraceabilityReceiptSource = "acceptance" | "batch";

export type TraceabilityReceipt = {
  /** Уникальный ключ в списке: `acceptance:<doc>:<row>` или `batch:<id>`. */
  key: string;
  source: TraceabilityReceiptSource;
  productName: string;
  supplier: string;
  /** Номер партии: код складской партии или номер из строки приёмки. */
  batchNumber: string;
  /** Связь со складской партией — только у `source = "batch"`. */
  batchId: string;
  /** Дата производства (ISO), если её удалось прочитать. */
  productionDate: string;
  /** Дата поступления (ISO). */
  receivedAt: string;
  /** «Годен до» (ISO). */
  expiryDate: string;
  quantity: number;
  /** Единица: kg, g, t, l, ml, pcs. */
  unit: string;
  /** Код журнала приёмки (для подписи источника); у партии пусто. */
  journalCode: string;
};

export type ReceiptAcceptanceDocument = {
  id: string;
  templateCode: string;
  config: unknown;
};

export type ReceiptBatch = {
  id: string;
  code: string;
  productName: string;
  supplier: string | null;
  quantity: number;
  unit: string;
  receivedAt: Date | string | null;
  expiryDate: Date | string | null;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function isoDay(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  }
  const raw = text(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return "";
}

/**
 * Номер партии из свободного текста «Объём, номер партии, дата пр-ва»:
 * «10 кг, партия 1234, 01.12.2026», «№ А-15», «п. 77», «lot 5/2».
 * Номер должен содержать цифру («партия от 01.12» — не номер). Не нашли явной пометки — пусто: случайное число из объёма за номер не берём.
 */
export function extractBatchNumber(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  const match =
    /(?<!\p{L})(?:парт\p{L}*|лот|lot|batch|п\.)\s*(?:№|#)?\s*[:\-]?\s*([\p{L}\p{N}\-\/.]*\p{N}[\p{L}\p{N}\-\/.]*)/iu.exec(raw) ??
    /(?:№|#)\s*([\p{L}\p{N}\-\/.]*\p{N}[\p{L}\p{N}\-\/.]*)/u.exec(raw);
  if (!match) return "";
  return match[1].replace(/[.,;]+$/, "").slice(0, 60);
}

/** Дата производства из того же текста: «01.12.2026», «01.12.26», «2026-12-01». */
export function extractProductionDate(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return validIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const ru = /(\d{1,2})[./](\d{1,2})[./](\d{2,4})/.exec(raw);
  if (!ru) return "";
  const year = ru[3].length === 2 ? 2000 + Number(ru[3]) : Number(ru[3]);
  return validIso(year, Number(ru[2]), Number(ru[1]));
}

function validIso(year: number, month: number, day: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return date.toISOString().slice(0, 10);
}

/** Строки приёмки документа как поступления (без отклонённых и пустых). */
export function acceptanceDocumentReceipts(document: ReceiptAcceptanceDocument): TraceabilityReceipt[] {
  const config = document.config;
  if (!config || typeof config !== "object" || Array.isArray(config)) return [];
  const rows = (config as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const receipts: TraceabilityReceipt[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const productName = text(row.productName);
    if (!productName) continue;
    if (row.acceptanceDecision === "reject") continue;
    const batchInfo = text(row.batchInfo);
    const { quantity, unit } = parseAcceptanceQuantity(batchInfo);
    receipts.push({
      key: `acceptance:${document.id}:${text(row.id) || receipts.length}`,
      source: "acceptance",
      productName,
      supplier: text(row.supplier) || text(row.manufacturerSupplier) || text(row.manufacturer),
      batchNumber: text(row.batchCode) || extractBatchNumber(batchInfo),
      batchId: text(row.batchId),
      productionDate: extractProductionDate(batchInfo),
      receivedAt: isoDay(row.deliveryDate),
      expiryDate: isoDay(row.shelfLifeDate) || isoDay(row.expiryDate),
      quantity,
      unit,
      journalCode: document.templateCode,
    });
  }
  return receipts;
}

export function batchReceipt(batch: ReceiptBatch): TraceabilityReceipt {
  return {
    key: `batch:${batch.id}`,
    source: "batch",
    productName: text(batch.productName),
    supplier: text(batch.supplier),
    batchNumber: text(batch.code),
    batchId: batch.id,
    productionDate: "",
    receivedAt: isoDay(batch.receivedAt),
    expiryDate: isoDay(batch.expiryDate),
    quantity: Number.isFinite(batch.quantity) ? batch.quantity : 0,
    unit: text(batch.unit) || "kg",
    journalCode: "",
  };
}

/**
 * Всё поступившее одним списком: новые сверху, без повторов. Строка
 * приёмки, по которой уже заведена партия из списка, показывается
 * партией (у неё код и связь со складом).
 */
export function buildTraceabilityReceipts(params: {
  documents: ReceiptAcceptanceDocument[];
  batches: ReceiptBatch[];
  limit?: number;
}): TraceabilityReceipt[] {
  const batches = params.batches.map(batchReceipt).filter((item) => item.productName);
  const batchIds = new Set(batches.map((item) => item.batchId));
  const acceptance = params.documents
    .flatMap(acceptanceDocumentReceipts)
    .filter((item) => !(item.batchId && batchIds.has(item.batchId)))
    .map((item) => ({ ...item, batchId: "" }));
  const all = [...acceptance, ...batches];
  all.sort((a, b) => {
    if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? 1 : -1;
    // В один день: партия (у неё номер и связь) раньше строки приёмки.
    if (a.source !== b.source) return a.source === "batch" ? -1 : 1;
    return 0;
  });
  return all.slice(0, params.limit ?? TRACEABILITY_RECEIPT_LIMIT);
}

/** Поиск в окне выбора: название, поставщик, номер партии; регистр и ё/е не важны. */
export function matchesReceiptQuery(receipt: TraceabilityReceipt, query: string): boolean {
  const needle = suggestSearchKey(query);
  if (!needle) return true;
  return suggestSearchKey(`${receipt.productName} ${receipt.supplier} ${receipt.batchNumber}`).includes(needle);
}

function quantityText(quantity: number): string {
  return quantity > 0 ? String(Math.round(quantity * 1000) / 1000) : "";
}

/** Что подставить в блок «Поступило в цех сырья» строки прослеживаемости. */
export function receiptToIncomingFields(receipt: TraceabilityReceipt): {
  rawMaterialName: string;
  batchNumber: string;
  batchId: string;
  packagingDate: string;
  quantityKg: string;
  quantityPieces: string;
} {
  let quantityKg = "";
  let quantityPieces = "";
  if (receipt.unit === "pcs") quantityPieces = quantityText(receipt.quantity);
  else if (receipt.unit === "kg") quantityKg = quantityText(receipt.quantity);
  else if (receipt.unit === "g") quantityKg = quantityText(receipt.quantity / 1000);
  else if (receipt.unit === "t") quantityKg = quantityText(receipt.quantity * 1000);
  return {
    rawMaterialName: receipt.productName,
    batchNumber: receipt.batchNumber,
    batchId: receipt.source === "batch" ? receipt.batchId : "",
    packagingDate: receipt.productionDate,
    quantityKg,
    quantityPieces,
  };
}
