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
  /** Клетки, уже заполненные другими строками того же дня: их не дописываем. */
  takenByOthers?: ReadonlySet<string>;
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
  for (const key of params.takenByOthers ?? []) {
    if (key in merged.temperatures) merged.temperatures[key] = current.temperatures[key] ?? null;
  }
  if (JSON.stringify(merged) === JSON.stringify(current)) return null;
  return { where: { id: params.existing.id }, data: { data: merged } };
}

/**
 * Строк за день может быть несколько: каждый, кто снял показание по QR,
 * пишет свою (уникальность — документ × сотрудник × дата), плюс заготовка
 * сидера. Журнал показывает их сведёнными в одну колонку дня. Раньше
 * действия журнала отвечали на это 409 «Обнаружены дублирующиеся строки»,
 * и в журнал нельзя было даже добавить холодильник (2026-12-18).
 *
 * «Заполнить» дописывает одну строку дня — ответственного, а нет её —
 * первую — и только клетки, которых нет ни в одной строке дня: замер или
 * отметка «обсл»/«рем» коллеги не перекрывается выдуманным числом.
 */
export function buildColdEquipmentDayAutoFillUpdate(params: {
  dayEntries: ReadonlyArray<{ id: string; employeeId: string; data: unknown }>;
  responsibleUserId: string;
  config: ColdEquipmentDocumentConfig;
  dateKey: string;
  responsibleTitle: string | null;
}): { where: { id: string }; data: { data: ColdEquipmentEntryData } } | null {
  const { dayEntries, ...rest } = params;
  if (dayEntries.length === 0) return null;
  const target =
    dayEntries.find((entry) => entry.employeeId === params.responsibleUserId) ?? dayEntries[0];
  const takenByOthers = new Set<string>();
  for (const entry of dayEntries) {
    if (entry.id === target.id) continue;
    const data = normalizeColdEquipmentEntryData(entry.data);
    for (const [key, value] of Object.entries(data.temperatures)) {
      if (value != null) takenByOthers.add(key);
    }
    for (const key of Object.keys(data.statuses ?? {})) takenByOthers.add(key);
  }
  return buildColdEquipmentAutoFillUpdate({ ...rest, existing: target, takenByOthers });
}
