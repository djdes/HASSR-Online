import { normalizeFryerOilEntryData, type FryerOilEntryData } from "@/lib/fryer-oil-document";
import { pasteRecord, splitPasteTime } from "@/lib/journal-row-paste";

export function parseFryerOilClipboardRow(value: unknown): FryerOilEntryData | null {
  return pasteRecord(value) ? normalizeFryerOilEntryData(value) : null;
}

export type FryerOilPasteEdit = {
  index: number;
  /** «HH:MM» из окна. */
  startTime: string;
  endTime: string;
  carryoverKg: string;
  disposedKg: string;
};

function kilograms(value: string): number {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function hourMinute(value: string): { hour: number | null; minute: number | null } {
  const { hour, minute } = splitPasteTime(value);
  return hour ? { hour: Number(hour), minute: Number(minute) } : { hour: null, minute: null };
}

/**
 * Записи фритюра другим днём: жир, фритюрница, продукция, оценки
 * качества и контролёр — из копии; дата — из окна; время начала и
 * окончания, переходящий остаток и утилизированный жир — по строке из
 * окна.
 */
export function buildPastedFryerOilEntries(input: {
  source: readonly FryerOilEntryData[];
  edits: readonly FryerOilPasteEdit[];
  date: string;
}): FryerOilEntryData[] {
  const items: FryerOilEntryData[] = [];
  for (const edit of input.edits) {
    const source = input.source[edit.index];
    if (!source) continue;
    const start = hourMinute(edit.startTime);
    const end = hourMinute(edit.endTime);
    items.push(
      normalizeFryerOilEntryData({
        ...source,
        startDate: input.date,
        startHour: start.hour,
        startMinute: start.minute,
        endHour: end.hour,
        endMinute: end.minute,
        carryoverKg: kilograms(edit.carryoverKg),
        disposedKg: kilograms(edit.disposedKg),
      })
    );
  }
  return items;
}
