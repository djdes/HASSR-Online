/**
 * Поставщики и производители из уже заполненных журналов — client-safe,
 * без БД (2026-12-11).
 *
 * До этого у каждого журнала был свой список (`config.manufacturers`,
 * `config.suppliers`), и в новом документе не было тех, кого вводили в
 * прошлых. Отсюда общая память организации (`NameSuggestion`, области
 * `manufacturer` и `supplier`) один раз добирает всё, что уже есть в
 * документах (`name-suggestions-db.ts`, ленивый перенос).
 */

import { normalizeSuggestionValue, suggestionKey } from "@/lib/name-suggestions";

/** Журналы, где есть производитель/поставщик. */
export const PARTNER_JOURNAL_CODES = [
  "incoming_control",
  "acceptance",
  "incoming_raw_materials_control",
  "perishable_rejection",
  "product_writeoff",
] as const;

export type PartnerNames = { manufacturer: string[]; supplier: string[] };

function pushUnique(into: string[], seen: Set<string>, raw: unknown) {
  const value = normalizeSuggestionValue(raw);
  if (!value) return;
  const key = suggestionKey(value);
  if (seen.has(key)) return;
  seen.add(key);
  into.push(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Производители и поставщики из конфига документа: строки (`manufacturer`,
 * `supplier`, общая графа `manufacturerSupplier` — в оба списка), списки
 * документа (`manufacturers`, `suppliers`) и поставщик шапки списания
 * (`supplierName`). Строки идут первыми — свежие записи важнее списков.
 */
export function collectPartnerNamesFromConfig(config: unknown): PartnerNames {
  const result: PartnerNames = { manufacturer: [], supplier: [] };
  const record = asRecord(config);
  if (!record) return result;
  const seenManufacturer = new Set<string>();
  const seenSupplier = new Set<string>();
  const rows = asArray(record.rows);
  // Последние строки — последними введённые: идём с конца.
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = asRecord(rows[index]);
    if (!row) continue;
    pushUnique(result.manufacturer, seenManufacturer, row.manufacturer);
    pushUnique(result.supplier, seenSupplier, row.supplier);
    pushUnique(result.manufacturer, seenManufacturer, row.manufacturerSupplier);
    pushUnique(result.supplier, seenSupplier, row.manufacturerSupplier);
  }
  for (const item of asArray(record.manufacturers)) pushUnique(result.manufacturer, seenManufacturer, item);
  for (const item of asArray(record.suppliers)) pushUnique(result.supplier, seenSupplier, item);
  pushUnique(result.supplier, seenSupplier, record.supplierName);
  return result;
}

/** Слить списки нескольких документов: без повторов, порядок первого появления. */
export function mergePartnerNames(lists: readonly PartnerNames[]): PartnerNames {
  const result: PartnerNames = { manufacturer: [], supplier: [] };
  const seenManufacturer = new Set<string>();
  const seenSupplier = new Set<string>();
  for (const list of lists) {
    for (const value of list.manufacturer) pushUnique(result.manufacturer, seenManufacturer, value);
    for (const value of list.supplier) pushUnique(result.supplier, seenSupplier, value);
  }
  return result;
}
