import { createTraceabilityRow, type TraceabilityRow } from "@/lib/traceability-document";

/**
 * Вставка скопированных строк журнала прослеживаемости.
 *
 * Типичная варка повторяется: то же сырьё, тот же ПФ, то же количество,
 * меняются номера партий сырья и даты фасовки. Окно вставки отдаёт по
 * каждой строке номер партии, дату фасовки и номер партии выпуска плюс
 * одну дату на все строки — остальное берётся из копии.
 */
export type TraceabilityPasteEdit = {
  /** Индекс строки в «скопированном». */
  index: number;
  batchNumber: string;
  packagingDate: string;
  /** Номер партии выпуска; не передан — как в копии. */
  outgoingBatchNumber?: string;
};

export type TraceabilityPasteResponsible = {
  responsibleRole: string | null;
  responsibleEmployeeId: string | null;
  responsibleEmployee: string | null;
};

export function buildPastedTraceabilityRows(input: {
  source: readonly TraceabilityRow[];
  edits: readonly TraceabilityPasteEdit[];
  /** ISO-день для всех вставляемых строк. */
  date: string;
  /**
   * Сотрудники документа: чужой (из другой организации) ответственный не
   * переносится. Пустой набор — проверки нет.
   */
  employeeIds: ReadonlySet<string>;
  /** Ответственный документа по умолчанию — замена чужому. */
  fallbackResponsible: TraceabilityPasteResponsible;
}): TraceabilityRow[] {
  const rows: TraceabilityRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const batchNumber = edit.batchNumber.trim();
    // Связь с партией склада — только пока номер тот же: новая партия
    // сырья — это другая партия склада.
    const keepBatchLink = Boolean(source.incoming.batchId) && batchNumber === source.incoming.batchNumber.trim();
    // Пустой список сотрудников — судить не по чему, ответственный как в копии.
    const foreignEmployee =
      input.employeeIds.size > 0 &&
      Boolean(source.responsibleEmployeeId) &&
      !input.employeeIds.has(source.responsibleEmployeeId!);
    const responsible = foreignEmployee
      ? input.fallbackResponsible
      : {
          responsibleRole: source.responsibleRole,
          responsibleEmployeeId: source.responsibleEmployeeId,
          responsibleEmployee: source.responsibleEmployee,
        };
    rows.push(
      createTraceabilityRow({
        date: input.date,
        incoming: {
          rawMaterialName: source.incoming.rawMaterialName,
          batchNumber,
          packagingDate: edit.packagingDate,
          quantityPieces: source.incoming.quantityPieces,
          quantityKg: source.incoming.quantityKg,
          ...(keepBatchLink ? { batchId: source.incoming.batchId } : {}),
        },
        outgoing: {
          ...source.outgoing,
          ...(edit.outgoingBatchNumber !== undefined
            ? { batchNumber: edit.outgoingBatchNumber.trim() }
            : {}),
        },
        ...responsible,
      })
    );
  }
  return rows;
}
