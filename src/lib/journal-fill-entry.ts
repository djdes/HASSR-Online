/**
 * Журналы записей (`JournalEntry`) в заполнении по QR и в мессенджере.
 *
 * Большинство журналов — документы: запись по QR ложится в строку
 * документа (`JournalDocumentEntry`). Журнал записей (сейчас — мониторинг
 * ККТ) документа не имеет: его страница, PDF и блок ППК «ККТ» читают
 * только `JournalEntry`. Раньше QR писал и его в ячейку «сотрудник × день»
 * служебного документа — измерение не появлялось в журнале, а следующее
 * затирало предыдущее (жалоба ООО «Ранкон», декабрь 2026).
 */
import { hasDocumentFillUi } from "@/lib/journal-document-helpers";

/** У журнала нет документного экрана — его записи живут в `JournalEntry`. */
export function isEntryJournalCode(code: string): boolean {
  return !hasDocumentFillUi(code);
}

type TemplateFieldLike = { key?: unknown };

/**
 * Данные записи из значений формы: только колонки журнала (служебные ключи
 * формы — `__off`, `__correction` и т.п. — не пишутся) и комментарий формы,
 * если его написали. `source` — откуда запись: «qr» или канал мессенджера.
 */
export function entryDataFromFill(
  templateFields: readonly TemplateFieldLike[],
  values: Record<string, unknown>,
  source = "qr"
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of templateFields) {
    const key = typeof field?.key === "string" ? field.key : null;
    if (!key || !(key in values)) continue;
    const value = values[key];
    if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) continue;
    data[key] = value;
  }
  const comment = typeof values.comment === "string" ? values.comment.trim() : "";
  if (comment && !("comment" in data)) data.comment = comment;
  data.source = source;
  return data;
}
