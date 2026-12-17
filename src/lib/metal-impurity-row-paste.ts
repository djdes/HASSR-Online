import {
  createMetalImpurityRow,
  getMetalImpurityOptionName,
  type MetalImpurityDocumentConfig,
  type MetalImpurityOption,
  type MetalImpurityRow,
} from "@/lib/metal-impurity-document";
import { isForeignEmployee, pasteRecord, pasteText } from "@/lib/journal-row-paste";

/**
 * Копия строки журнала металлопримесей. Сырьё и поставщик в строке — id
 * справочника своего документа (`mat-1`), в другом документе этот id
 * значит другое или ничего. Поэтому в буфер кладём и названия: при
 * вставке они находятся в справочнике документа или добавляются в него.
 */
export type MetalImpurityClipboardRow = {
  row: MetalImpurityRow;
  materialName: string;
  supplierName: string;
};

export function toMetalImpurityClipboardRow(
  row: MetalImpurityRow,
  config: Pick<MetalImpurityDocumentConfig, "materials" | "suppliers">
): MetalImpurityClipboardRow {
  const name = (options: MetalImpurityOption[], id: string) => {
    const found = getMetalImpurityOptionName(options, id);
    return found === "—" ? "" : found;
  };
  return { row, materialName: name(config.materials, row.materialId), supplierName: name(config.suppliers, row.supplierId) };
}

export function parseMetalImpurityClipboardRow(value: unknown): MetalImpurityClipboardRow | null {
  const record = pasteRecord(value);
  const row = pasteRecord(record?.row);
  if (!record || !row) return null;
  return {
    row: {
      id: pasteText(row.id),
      date: pasteText(row.date),
      materialId: pasteText(row.materialId),
      supplierId: pasteText(row.supplierId),
      consumedQuantityKg: pasteText(row.consumedQuantityKg),
      impurityQuantityG: pasteText(row.impurityQuantityG),
      impurityCharacteristic: pasteText(row.impurityCharacteristic),
      responsibleRole: pasteText(row.responsibleRole),
      responsibleEmployeeId: pasteText(row.responsibleEmployeeId) || null,
      responsibleName: pasteText(row.responsibleName),
    },
    materialName: pasteText(record.materialName),
    supplierName: pasteText(record.supplierName),
  };
}

export type MetalImpurityPasteEdit = {
  index: number;
  consumedQuantityKg: string;
  impurityQuantityG: string;
};

/**
 * Новые строки из скопированных: дата — из окна, расход сырья и масса
 * примесей — из окна, сырьё, поставщик, характеристика и ответственный —
 * из копии. Возвращает и справочники: в них могли добавиться названия.
 */
export function buildPastedMetalImpurityRows(input: {
  source: readonly MetalImpurityClipboardRow[];
  edits: readonly MetalImpurityPasteEdit[];
  date: string;
  config: Pick<MetalImpurityDocumentConfig, "materials" | "suppliers" | "responsiblePosition" | "responsibleEmployeeId" | "responsibleEmployee">;
  employeeIds: ReadonlySet<string>;
}): { rows: MetalImpurityRow[]; materials: MetalImpurityOption[]; suppliers: MetalImpurityOption[] } {
  const materials = [...input.config.materials];
  const suppliers = [...input.config.suppliers];

  const resolve = (options: MetalImpurityOption[], name: string, prefix: string) => {
    if (!name) return "";
    const key = name.toLocaleLowerCase("ru");
    const found = options.find((item) => item.name.trim().toLocaleLowerCase("ru") === key);
    if (found) return found.id;
    const created = { id: `${prefix}-${Date.now().toString(36)}-${options.length + 1}`, name };
    options.push(created);
    return created.id;
  };

  const rows: MetalImpurityRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const foreign = isForeignEmployee(source.row.responsibleEmployeeId, input.employeeIds);
    rows.push(
      createMetalImpurityRow({
        date: input.date,
        materialId: resolve(materials, source.materialName, "material"),
        supplierId: resolve(suppliers, source.supplierName, "supplier"),
        consumedQuantityKg: edit.consumedQuantityKg.trim(),
        impurityQuantityG: edit.impurityQuantityG.trim(),
        impurityCharacteristic: source.row.impurityCharacteristic,
        ...(foreign
          ? {
              responsibleRole: input.config.responsiblePosition,
              responsibleEmployeeId: input.config.responsibleEmployeeId,
              responsibleName: input.config.responsibleEmployee,
            }
          : {
              responsibleRole: source.row.responsibleRole,
              responsibleEmployeeId: source.row.responsibleEmployeeId,
              responsibleName: source.row.responsibleName,
            }),
      })
    );
  }
  return { rows, materials, suppliers };
}
