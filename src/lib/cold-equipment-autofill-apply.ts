/**
 * «Заполнить» в журнале холодильников (`apply_auto_fill`) для строки дня,
 * которая уже есть: дописываем пустые клетки и больше ничего.
 *
 * Строку дня мог завести сотрудник по QR или задача TasksFlow — она
 * принадлежит тому, кто снял показание. Раньше действие переписывало её
 * `employeeId` на ответственного документа: в журнале пропадало, кто мерил,
 * следующий скан того же сотрудника заводил вторую строку на этот день, и
 * дальше «Заполнить» отвечало 409 про дубли (2026-11-26).
 */
import {
  buildColdEquipmentAutoFillEntryData,
  mergeColdEquipmentEntryData,
  normalizeColdEquipmentEntryData,
  syncColdEquipmentEntryDataWithConfig,
  type ColdEquipmentDocumentConfig,
  type ColdEquipmentEntryData,
} from "@/lib/cold-equipment-document";

/** Аргументы `journalDocumentEntry.update` или null, если дописывать нечего. */
export function buildColdEquipmentAutoFillUpdate(params: {
  existing: { id: string; employeeId: string; data: unknown };
  /** Ответственный документа: его должность пишем только в его строку. */
  responsibleUserId: string;
  config: ColdEquipmentDocumentConfig;
  dateKey: string;
  responsibleTitle: string | null;
}): { where: { id: string }; data: { data: ColdEquipmentEntryData } } | null {
  const current = syncColdEquipmentEntryDataWithConfig(
    normalizeColdEquipmentEntryData(params.existing.data),
    params.config
  );
  const merged = mergeColdEquipmentEntryData(
    current,
    buildColdEquipmentAutoFillEntryData({
      config: params.config,
      dateKey: params.dateKey,
      // Строка QR или задачи — не ответственного: должность документа в
      // неё не пишем (как движок автозаполнения для климата).
      responsibleTitle:
        params.existing.employeeId === params.responsibleUserId
          ? params.responsibleTitle
          : null,
    })
  );
  if (JSON.stringify(merged) === JSON.stringify(current)) return null;
  return { where: { id: params.existing.id }, data: { data: merged } };
}
