/**
 * A journal long enough for several pages (spec AC3: «page numbers on every page»).
 * Builds the month's PDF with the product's own functions — the table of the files and the
 * PDF writer — out of 140 records, and writes it next to this file.
 *
 *   node --import tsx .agent/tasks/own-journals-reach-2026-12-08/raw/long-pdf.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { type ChecklistDefinition } from "@/lib/custom-checklists";
import { ownJournalExportTable, type OwnJournalExportWords } from "@/lib/own-journal-export";
import { ownJournalPdf } from "@/lib/own-journal-files";
import { ownJournalMonthSheet, type OwnJournalLabels, type OwnJournalRecord } from "@/lib/own-journal-sheet";
import { newJournalQuestion, newJournalSection } from "@/lib/own-journals";

const TZ = "Europe/Moscow";
const MONTH = "2026-12";
const labels: OwnJournalLabels = { yes: "Да", no: "Нет", na: "Н/п", checked: "Да", unchecked: "Нет", signed: "Подписано", photos: (count) => `фото: ${count}` };
const words: OwnJournalExportWords = {
  number: "№",
  moment: "Дата и время",
  note: "Примечание",
  score: "Итог, %",
  signer: "Ответственный",
  criterion: "Критерий",
  editedMark: "испр.",
  editsLegend: "Исправления",
  editItemRow: ({ number, name, moment }) => `№ ${number} — ${name}, ${moment}`,
  editItemDay: ({ day, name, moment }) => `${day}-е число — ${name}, ${moment}`,
  daysLegend: "В клетке — ответ последней записи за день; нарушение выделено.",
  signersLegend: "Ответственные",
};

const temp = { ...newJournalQuestion("number", "q1", "Температура"), unit: "°C", violation: { operator: "not_between" as const, value: 2, upper: 6 } };
const definition: ChecklistDefinition = {
  description: "",
  sections: [newJournalSection("s1", "c1", "Камера", [temp, newJournalQuestion("yes_no", "q2", "Дверь закрыта")])],
};

const records: OwnJournalRecord[] = Array.from({ length: 140 }, (_, index) => {
  const day = String((index % 28) + 1).padStart(2, "0");
  const hour = String(8 + (index % 10)).padStart(2, "0");
  return {
    id: `r${index}`,
    completedAt: `2026-12-${day}T${hour}:00:00+03:00`,
    completedByName: index % 2 ? "Волкова Анна Дмитриевна" : "Крылов Денис Сергеевич",
    snapshot: definition,
    answers: { q1: index % 9 === 0 ? 9 : 4, q2: index % 9 === 0 ? "no" : "yes" },
    evidence: {},
  };
});

const sheet = ownJournalMonthSheet({ structure: definition, scoring: true, records, monthKey: MONTH, timeZone: TZ, labels, naShort: "н/п" });
const table = ownJournalExportTable({ form: "rows", ...sheet, timeZone: TZ, words });
const pdf = ownJournalPdf({
  organization: "Тестовая организация",
  title: "Температура камеры — длинный месяц",
  monthKey: MONTH,
  monthOpen: false,
  frequency: "5 раз в день",
  table,
  locale: "ru",
  emptyText: "",
  words: { period: "Период", sheetName: "Журнал" },
});
const target = path.join(__dirname, "journal-long.pdf");
writeFileSync(target, pdf);
console.log(`${records.length} records → ${target} (${pdf.byteLength} bytes)`);
