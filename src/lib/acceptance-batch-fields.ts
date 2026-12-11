import { extractBatchNumber, extractProductionDate, formatRuDay } from "@/lib/incoming-receipts";

/**
 * «Объём, номер партии, дата пр-ва» строки приёмки тремя полями
 * (spec acceptance-fields-and-object-trash-2026-12-11, AC1). Бланк печатает
 * одну колонку `batchInfo` — её собираем из полей; старые строки, где есть
 * только текст, разбираем обратно в поля для окна строки.
 */
export type AcceptanceBatchFields = {
  /** «10 кг», «24 шт.» — как написали. */
  volume: string;
  number: string;
  /** ISO-день. */
  productionDate: string;
};

type BatchSource = {
  batchInfo?: unknown;
  batchVolume?: unknown;
  batchNumber?: unknown;
  productionDate?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Строка уже хранит отдельные поля партии (хотя бы одно). */
export function hasAcceptanceBatchFields(row: BatchSource): boolean {
  return Boolean(text(row.batchVolume) || text(row.batchNumber) || text(row.productionDate));
}

const VOLUME_PATTERN =
  /(\d+(?:[.,]\d+)?)\s*(кг|kg|гр|г|g|тонн\p{L}*|т|мл|ml|л|l|шт\.?|уп\.?)(?![\p{L}])/iu;

/** Поля окна строки: сохранённые или разобранные из текста старой строки. */
export function splitAcceptanceBatchInfo(row: BatchSource): AcceptanceBatchFields {
  if (hasAcceptanceBatchFields(row)) {
    return {
      volume: text(row.batchVolume),
      number: text(row.batchNumber),
      productionDate: /^\d{4}-\d{2}-\d{2}$/.test(text(row.productionDate)) ? text(row.productionDate) : "",
    };
  }
  const info = text(row.batchInfo);
  const volume = VOLUME_PATTERN.exec(info);
  return {
    volume: volume ? `${volume[1]} ${volume[2]}` : "",
    number: extractBatchNumber(info),
    productionDate: extractProductionDate(info),
  };
}

/** Колонка бланка из полей: «10 кг, партия 1234, дата пр-ва 01.12.2026». */
export function composeAcceptanceBatchInfo(fields: AcceptanceBatchFields): string {
  return [
    fields.volume.trim(),
    fields.number.trim() ? `партия ${fields.number.trim()}` : "",
    fields.productionDate ? `дата пр-ва ${formatRuDay(fields.productionDate)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
