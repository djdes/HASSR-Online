import { createIntensiveCoolingRow, type IntensiveCoolingRow } from "@/lib/intensive-cooling-document";
import { isForeignEmployee, pasteRecord, pasteText, splitPasteTime } from "@/lib/journal-row-paste";

/** Строка из буфера: без истории правок и связи с задачей — их не переносим. */
export function parseIntensiveCoolingClipboardRow(value: unknown): IntensiveCoolingRow | null {
  const record = pasteRecord(value);
  if (!record) return null;
  return createIntensiveCoolingRow({
    id: pasteText(record.id) || undefined,
    productionDate: pasteText(record.productionDate),
    productionHour: pasteText(record.productionHour),
    productionMinute: pasteText(record.productionMinute),
    dishName: pasteText(record.dishName),
    startTemperature: pasteText(record.startTemperature),
    endTemperature: pasteText(record.endTemperature),
    correctiveAction: pasteText(record.correctiveAction),
    comment: pasteText(record.comment),
    responsibleTitle: pasteText(record.responsibleTitle),
    responsibleUserId: pasteText(record.responsibleUserId),
  });
}

export type IntensiveCoolingPasteEdit = {
  index: number;
  /** «HH:MM» из окна. */
  time: string;
  startTemperature: string;
  endTemperature: string;
};

/**
 * Новые строки охлаждения: блюдо, корректирующие действия, комментарий и
 * контролёр — из копии; дата — из окна, время и обе температуры — по
 * строке из окна. Новая строка без истории правок и без `sourceRowKey`
 * (иначе повторное выполнение задачи переписало бы её).
 */
export function buildPastedIntensiveCoolingRows(input: {
  source: readonly IntensiveCoolingRow[];
  edits: readonly IntensiveCoolingPasteEdit[];
  date: string;
  employeeIds: ReadonlySet<string>;
  fallbackResponsible: { responsibleTitle: string | null; responsibleUserId: string | null };
}): IntensiveCoolingRow[] {
  const rows: IntensiveCoolingRow[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const { hour, minute } = splitPasteTime(edit.time);
    const foreign = isForeignEmployee(source.responsibleUserId, input.employeeIds);
    rows.push(
      createIntensiveCoolingRow({
        productionDate: input.date,
        productionHour: hour,
        productionMinute: minute,
        dishName: source.dishName,
        startTemperature: edit.startTemperature,
        endTemperature: edit.endTemperature,
        correctiveAction: source.correctiveAction,
        comment: source.comment,
        responsibleTitle: foreign ? input.fallbackResponsible.responsibleTitle ?? "" : source.responsibleTitle,
        responsibleUserId: foreign ? input.fallbackResponsible.responsibleUserId ?? "" : source.responsibleUserId,
      })
    );
  }
  return rows;
}
