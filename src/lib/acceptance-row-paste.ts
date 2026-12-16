import { composeAcceptanceBatchInfo, splitAcceptanceBatchInfo } from "@/lib/acceptance-batch-fields";
import { createAcceptanceRow, type AcceptanceRow } from "@/lib/acceptance-document";

/**
 * Вставка скопированных строк журнала приёмки / входного контроля.
 *
 * Поставки повторяются: тот же товар, производитель, поставщик, те же
 * результаты проверки — меняются номер партии, даты, ТТН, температура.
 * Окно вставки отдаёт по каждой строке только эти поля плюс одну дату
 * поставки на все строки; время поставки — текущее.
 *
 * Ссылки на источник (ВСД Меркурия, партия склада, накладная ЭДО) у копии
 * не переносятся: копия — новая поставка, а не та же самая.
 */
export type AcceptancePasteVariant = "product" | "raw";

/** Поля, которые меняет окно вставки. */
export type AcceptancePasteValues = {
  batchNumber?: string;
  productionDate?: string;
  /** «Годен до» / «Предельный срок реализации» — одно поле на оба. */
  expiryDate?: string;
  accompanyingDocs?: string;
  productTemperature?: string;
};

export type AcceptancePasteEdit = { index: number; values: AcceptancePasteValues };

/** Значения окна вставки для строки (что предложить поменять). */
export function acceptancePasteValues(row: AcceptanceRow, variant: AcceptancePasteVariant): Record<string, string> {
  const expiryDate = row.shelfLifeDate || row.expiryDate || "";
  if (variant === "raw") return { expiryDate };
  const batch = splitAcceptanceBatchInfo(row);
  return {
    batchNumber: batch.number,
    productionDate: batch.productionDate,
    expiryDate,
    accompanyingDocs: row.accompanyingDocs || "",
    productTemperature: row.productTemperature || "",
  };
}

export function buildPastedAcceptanceRows(input: {
  source: readonly AcceptanceRow[];
  edits: readonly AcceptancePasteEdit[];
  variant: AcceptancePasteVariant;
  /** ISO-день поставки для всех строк. */
  deliveryDate: string;
  /** Текущее время: «ЧЧ», «ММ». */
  deliveryHour: string;
  deliveryMinute: string;
  /** Сотрудники документа; пустой набор — проверки нет. */
  userIds: ReadonlySet<string>;
  /** Ответственный документа по умолчанию — замена чужому. */
  fallbackResponsible: { responsibleTitle: string; responsibleUserId: string };
}): AcceptanceRow[] {
  const rows: AcceptanceRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const {
      id: _id,
      mercuryVsdUuid: _vsdUuid,
      mercuryVsdNumber: _vsdNumber,
      batchId: _batchId,
      batchCode: _batchCode,
      supplyDocumentId: _supplyId,
      supplyDocumentLine: _supplyLine,
      batchVolume: _volume,
      batchNumber: _number,
      productionDate: _productionDate,
      responsibleName: _responsibleName,
      ...rest
    } = source;
    const values = edit.values;
    const expiryDate = (values.expiryDate ?? source.shelfLifeDate ?? source.expiryDate ?? "").trim();
    const foreign =
      input.userIds.size > 0 && Boolean(source.responsibleUserId) && !input.userIds.has(source.responsibleUserId);
    const responsible = foreign
      ? { ...input.fallbackResponsible, responsibleName: undefined }
      : {
          responsibleTitle: source.responsibleTitle,
          responsibleUserId: source.responsibleUserId,
          responsibleName: source.responsibleName,
        };

    let batch: Partial<AcceptanceRow> = {};
    if (input.variant === "product") {
      const previous = splitAcceptanceBatchInfo(source);
      const fields = {
        volume: previous.volume,
        number: (values.batchNumber ?? previous.number).trim(),
        productionDate: (values.productionDate ?? previous.productionDate).trim(),
      };
      batch = {
        batchInfo: composeAcceptanceBatchInfo(fields),
        ...(fields.volume ? { batchVolume: fields.volume } : {}),
        ...(fields.number ? { batchNumber: fields.number } : {}),
        ...(fields.productionDate ? { productionDate: fields.productionDate } : {}),
        accompanyingDocs: (values.accompanyingDocs ?? source.accompanyingDocs ?? "").trim(),
        productTemperature: (values.productTemperature ?? source.productTemperature ?? "").trim(),
      };
    }

    const { responsibleName, ...responsibleRest } = responsible;
    rows.push(
      createAcceptanceRow({
        ...rest,
        ...batch,
        ...responsibleRest,
        ...(responsibleName ? { responsibleName } : {}),
        deliveryDate: input.deliveryDate,
        deliveryHour: input.deliveryHour,
        deliveryMinute: input.deliveryMinute,
        expiryDate,
        shelfLifeDate: expiryDate,
      })
    );
  }
  return rows;
}
