import { createProductWriteoffRow, type ProductWriteoffRow } from "@/lib/product-writeoff-document";
import { pasteRecord, pasteText } from "@/lib/journal-row-paste";

export function parseProductWriteoffClipboardRow(value: unknown): ProductWriteoffRow | null {
  const record = pasteRecord(value);
  if (!record) return null;
  return createProductWriteoffRow({
    id: pasteText(record.id) || undefined,
    productName: pasteText(record.productName),
    batchNumber: pasteText(record.batchNumber),
    productionDate: pasteText(record.productionDate),
    quantity: pasteText(record.quantity),
    discrepancyDescription: pasteText(record.discrepancyDescription),
    action: pasteText(record.action),
  });
}

export type ProductWriteoffPasteEdit = {
  index: number;
  batchNumber: string;
  productionDate: string;
  quantity: string;
};

/**
 * Строки нового акта из скопированных: ТМЦ, описание несоответствия и
 * действие — из копии; номер партии, дата выработки и количество — из
 * окна. Связь с «Учётом потерь» не переносится: новая строка — новая
 * потеря.
 */
export function buildPastedProductWriteoffRows(input: {
  source: readonly ProductWriteoffRow[];
  edits: readonly ProductWriteoffPasteEdit[];
}): ProductWriteoffRow[] {
  const rows: ProductWriteoffRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    rows.push(
      createProductWriteoffRow({
        productName: source.productName,
        batchNumber: edit.batchNumber,
        // Дата выработки в акте — свободный текст («02.04.2025»), как в окне строки.
        productionDate: edit.productionDate,
        quantity: edit.quantity,
        discrepancyDescription: source.discrepancyDescription,
        action: source.action,
      })
    );
  }
  return rows;
}
