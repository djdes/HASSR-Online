import { createPerishableRejectionRow, type PerishableRejectionRow } from "@/lib/perishable-rejection-document";
import { pasteIsoDay, pasteRecord, pasteText, pasteTextCells } from "@/lib/journal-row-paste";

/** Строка из буфера: без подписей, связи с задачей и с поступлением. */
export function parsePerishableRejectionClipboardRow(value: unknown): PerishableRejectionRow | null {
  const record = pasteRecord(value);
  if (!record) return null;
  return createPerishableRejectionRow({
    id: pasteText(record.id) || undefined,
    arrivalDate: pasteText(record.arrivalDate),
    arrivalTime: pasteText(record.arrivalTime),
    productName: pasteText(record.productName),
    productionDate: pasteText(record.productionDate),
    manufacturer: pasteText(record.manufacturer),
    supplier: pasteText(record.supplier),
    packaging: pasteText(record.packaging),
    quantity: pasteText(record.quantity),
    documentNumber: pasteText(record.documentNumber),
    organolepticResult: pasteText(record.organolepticResult) as PerishableRejectionRow["organolepticResult"],
    storageCondition: pasteText(record.storageCondition) as PerishableRejectionRow["storageCondition"],
    expiryDate: pasteText(record.expiryDate),
    expiryTime: pasteText(record.expiryTime),
    actualSaleDate: pasteText(record.actualSaleDate),
    actualSaleTime: pasteText(record.actualSaleTime),
    responsiblePerson: pasteText(record.responsiblePerson),
    note: pasteText(record.note),
    custom: pasteTextCells(record.custom),
  });
}

export type PerishableRejectionPasteEdit = {
  index: number;
  productionDate: string;
  expiryDate: string;
  quantity: string;
  documentNumber: string;
};

/**
 * Та же поставка скоропорта другим днём: изделие, изготовитель,
 * поставщик, фасовка, оценка, условия хранения и ответственный — из
 * копии. Дата поступления — из окна, время — «сейчас» (как у
 * «Повторить»); дата выработки, конечный срок, количество и номер
 * документа — по строке из окна. Фактическая реализация, подписи
 * комиссии и связи с задачей и поступлением не переносятся.
 */
export function buildPastedPerishableRejectionRows(input: {
  source: readonly PerishableRejectionRow[];
  edits: readonly PerishableRejectionPasteEdit[];
  date: string;
  /** «HH:MM» поступления. */
  arrivalTime: string;
}): PerishableRejectionRow[] {
  const rows: PerishableRejectionRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    rows.push(
      createPerishableRejectionRow({
        ...source,
        id: undefined,
        arrivalDate: input.date,
        arrivalTime: input.arrivalTime,
        productionDate: pasteIsoDay(edit.productionDate),
        expiryDate: pasteIsoDay(edit.expiryDate),
        quantity: edit.quantity,
        documentNumber: edit.documentNumber,
        actualSaleDate: "",
        actualSaleTime: "",
        signatures: undefined,
        sourceRowKey: undefined,
        receiptKey: undefined,
      })
    );
  }
  return rows;
}
