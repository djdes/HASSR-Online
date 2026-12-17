import { chainBrakerageTimes, type BrakerageTimeOffsets } from "@/lib/brakerage-times";
import { createFinishedProductRow, type FinishedProductDocumentRow } from "@/lib/finished-product-document";
import { pasteRecord, pasteText, pasteTextCells, splitPasteTime } from "@/lib/journal-row-paste";

/** Строка из буфера: без подписей комиссии и связи с задачей. */
export function parseFinishedProductClipboardRow(value: unknown): FinishedProductDocumentRow | null {
  const record = pasteRecord(value);
  if (!record) return null;
  return createFinishedProductRow({
    id: pasteText(record.id) || undefined,
    productionDateTime: pasteText(record.productionDateTime),
    rejectionTime: pasteText(record.rejectionTime),
    productName: pasteText(record.productName),
    organoleptic: pasteText(record.organoleptic),
    productTemp: pasteText(record.productTemp),
    correctiveAction: pasteText(record.correctiveAction),
    releasePermissionTime: pasteText(record.releasePermissionTime),
    courierTransferTime: pasteText(record.courierTransferTime),
    oxygenLevel: pasteText(record.oxygenLevel),
    responsiblePerson: pasteText(record.responsiblePerson),
    inspectorName: pasteText(record.inspectorName),
    organolepticValue: pasteText(record.organolepticValue),
    organolepticResult: pasteText(record.organolepticResult),
    releaseAllowed: record.releaseAllowed === "no" ? "no" : "yes",
    portionWeight: pasteText(record.portionWeight),
    note: pasteText(record.note),
    custom: pasteTextCells(record.custom),
  });
}

export type FinishedProductPasteEdit = {
  index: number;
  /** «HH:MM» изготовления из окна. */
  productionTime: string;
  portionWeight: string;
};

/**
 * Та же партия блюда в другой день (или другой документ): блюдо, оценка,
 * температура, люди — из копии. Изготовление — дата и время из окна,
 * бракераж и разрешение к реализации — от него сдвигами документа, как
 * у новой строки. Подписи комиссии, время передачи курьеру, примечание и
 * связь с задачей не переносятся: это новая проверка (как «Повторить»).
 */
export function buildPastedFinishedProductRows(input: {
  source: readonly FinishedProductDocumentRow[];
  edits: readonly FinishedProductPasteEdit[];
  date: string;
  offsets: Pick<BrakerageTimeOffsets, "rejectionAfterProductionMinutes" | "releaseAfterRejectionMinutes">;
}): FinishedProductDocumentRow[] {
  const rows: FinishedProductDocumentRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const { hour, minute } = splitPasteTime(edit.productionTime);
    const productionDateTime = hour ? `${input.date} ${hour}:${minute}` : "";
    const times = productionDateTime
      ? chainBrakerageTimes({ productionDateTime, releaseAllowed: source.releaseAllowed, offsets: input.offsets })
      : { rejectionTime: "", releasePermissionTime: "" };
    rows.push(
      createFinishedProductRow({
        ...source,
        id: undefined,
        productionDateTime,
        rejectionTime: times.rejectionTime,
        releasePermissionTime: times.releasePermissionTime,
        courierTransferTime: "",
        portionWeight: edit.portionWeight,
        note: "",
        signatures: undefined,
        sourceRowKey: undefined,
      })
    );
  }
  return rows;
}
