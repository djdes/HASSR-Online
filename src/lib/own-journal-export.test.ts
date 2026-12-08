import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type ChecklistDefinition } from "@/lib/custom-checklists";
import { newJournalQuestion, newJournalSection } from "@/lib/own-journals";
import {
  OWN_JOURNAL_COMPACT_LABELS,
  ownJournalColumnGroups,
  ownJournalDayGrid,
  ownJournalHasNotes,
  ownJournalHasScore,
  ownJournalRecordRow,
  type OwnJournalLabels,
  type OwnJournalRecord,
} from "@/lib/own-journal-sheet";
import {
  OWN_JOURNAL_LANDSCAPE_FROM,
  ownJournalExportFileName,
  ownJournalExportPath,
  ownJournalExportTable,
  parseOwnJournalExportFormat,
  type OwnJournalExportInput,
  type OwnJournalExportWords,
} from "@/lib/own-journal-export";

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

/** Два раздела: «Зал» (чисто, температура с нормой) и «Вход» (свет; «Нет» просит комментарий). */
function hall(): ChecklistDefinition {
  const sign = { ...newJournalQuestion("yes_no", "q3", "Свет работает"), weight: 2 };
  sign.logic = [{ id: "r1", condition: { operator: "eq", value: "no" }, actions: { comment: true, photos: 0 } }];
  const temp = { ...newJournalQuestion("number", "q2", "Температура"), unit: "°C", violation: { operator: "not_between" as const, value: 20, upper: 24 } };
  return {
    description: "",
    sections: [newJournalSection("s1", "c1", "Зал", [newJournalQuestion("yes_no", "q1", "Чисто"), temp]), newJournalSection("s2", "c2", "Вход", [sign])],
  };
}

function fridge(): ChecklistDefinition {
  const temp = { ...newJournalQuestion("number", "t", "Температура"), unit: "°C", weight: 0, violation: { operator: "not_between" as const, value: 2, upper: 6 } };
  return { description: "", sections: [newJournalSection("s", "c", "Холодильник", [temp])] };
}

function record(id: string, completedAt: string, answers: Record<string, unknown>, extra: Partial<OwnJournalRecord> = {}, snapshot = hall()): OwnJournalRecord {
  return { id, completedAt, completedByName: "Иванова Анна", snapshot, answers, evidence: {}, ...extra };
}

function input(form: "rows" | "days", definition: ChecklistDefinition, records: OwnJournalRecord[], scoring = true): OwnJournalExportInput {
  const groups = ownJournalColumnGroups(definition);
  const columns = groups.flatMap((group) => group.columns);
  const compact = records.map((item) => ownJournalRecordRow(columns, item, OWN_JOURNAL_COMPACT_LABELS, true));
  return {
    form,
    groups,
    rows: records.map((item) => ownJournalRecordRow(columns, item, labels)),
    grid: ownJournalDayGrid(columns, compact, MONTH, TZ),
    hasScore: scoring && ownJournalHasScore(definition),
    hasNotes: ownJournalHasNotes(definition),
    timeZone: TZ,
    words,
  };
}

const text = (row: { text: string }[]) => row.map((cell) => cell.text);

describe("файл своего журнала: «Записи строками»", () => {
  const good = record("r1", "2026-12-01T06:05:00.000Z", { q1: "yes", q2: 22, q3: "yes" });
  const bad = record(
    "r2",
    "2026-12-02T07:10:00.000Z",
    { q1: "yes", q2: 27, q3: "no" },
    { evidence: { q3: { comment: "Лампа перегорела" } }, editedAt: "2026-12-02T09:00:00.000Z", editedByName: "Петров Пётр" },
  );

  it("шапка в две строки: разделы над графами критериев, служебные графы — на обе строки", () => {
    const table = ownJournalExportTable(input("rows", hall(), [good, bad]));
    assert.deepEqual(table.head[0], [
      { text: "№", rowSpan: 2 },
      { text: "Дата и время", rowSpan: 2 },
      { text: "Зал", colSpan: 2 },
      { text: "Вход", colSpan: 1 },
      { text: "Примечание", rowSpan: 2 },
      { text: "Итог, %", rowSpan: 2 },
      { text: "Ответственный", rowSpan: 2 },
    ]);
    assert.deepEqual(text(table.head[1]), ["Чисто", "Температура, °C", "Свет работает"]);
    assert.equal(table.widths.length, 8);
    assert.equal(table.landscape, false);
  });

  it("строки — те же значения, что на листе: номер, время, ответы, примечание, итог, ответственный", () => {
    const table = ownJournalExportTable(input("rows", hall(), [good, bad]));
    assert.deepEqual(text(table.body[0]), ["1", "01.12 09:05", "Да", "22", "Да", "", "100", "Иванова Анна"]);
    assert.deepEqual(text(table.body[1]), ["2", "02.12 10:10 испр.", "Да", "27", "Нет", "Лампа перегорела", "25", "Иванова Анна"]);
  });

  it("нарушение выделено в клетке ответа и в итоге; хорошая запись — без выделения", () => {
    const table = ownJournalExportTable(input("rows", hall(), [good, bad]));
    assert.deepEqual(table.body[0].map((cell) => !!cell.violation), [false, false, false, false, false, false, false, false]);
    assert.deepEqual(table.body[1].map((cell) => !!cell.violation), [false, false, false, true, true, false, true, false]);
  });

  it("исправления перечислены под таблицей с номером записи", () => {
    const table = ownJournalExportTable(input("rows", hall(), [good, bad]));
    assert.deepEqual(table.notes, ["Исправления: № 2 — Петров Пётр, 02.12 12:00."]);
    assert.deepEqual(ownJournalExportTable(input("rows", hall(), [good])).notes, []);
  });

  it("один раздел — шапка в одну строку; без оценки и примечаний этих граф нет", () => {
    const table = ownJournalExportTable(input("rows", fridge(), [record("r", "2026-12-03T05:00:00.000Z", { t: 4 }, {}, fridge())]));
    assert.deepEqual(table.head, [[{ text: "№", rowSpan: undefined }, { text: "Дата и время", rowSpan: undefined }, { text: "Температура, °C" }, { text: "Ответственный", rowSpan: undefined }]]);
    assert.deepEqual(text(table.body[0]), ["1", "03.12 08:00", "4", "Иванова Анна"]);
  });

  it("оценку выключили — графы «Итог, %» в файле нет, как и на листе", () => {
    const table = ownJournalExportTable(input("rows", hall(), [good], false));
    assert.equal(table.head[0].some((cell) => cell.text === "Итог, %"), false);
    assert.equal(table.body[0].length, 7);
  });

  it("широкий журнал печатается альбомным", () => {
    const wide: ChecklistDefinition = {
      description: "",
      sections: [newJournalSection("s", "c", "Раздел", Array.from({ length: OWN_JOURNAL_LANDSCAPE_FROM }, (_, index) => newJournalQuestion("text", `t${index}`, `Графа ${index + 1}`)))],
    };
    assert.equal(ownJournalExportTable(input("rows", wide, [])).landscape, true);
  });

  it("месяц без записей — шапка есть, строк нет", () => {
    const table = ownJournalExportTable(input("rows", hall(), []));
    assert.equal(table.head.length, 2);
    assert.deepEqual(table.body, []);
  });
});

describe("файл своего журнала: «По дням месяца»", () => {
  const first = record("d1", "2026-12-01T06:00:00.000Z", { q1: "yes", q2: 22, q3: "yes" });
  const third = record("d3", "2026-12-03T06:00:00.000Z", { q1: "no", q2: 30, q3: "yes" }, { completedByName: "Петров Пётр", editedAt: "2026-12-03T08:30:00.000Z", editedByName: "Иванова Анна" });

  it("графа названий и 31 день; разделы — строками на всю ширину", () => {
    const table = ownJournalExportTable(input("days", hall(), [first, third]));
    assert.equal(table.head[0].length, 32);
    assert.deepEqual(text(table.head[0]).slice(0, 4), ["Критерий", "1", "2", "3"]);
    assert.deepEqual(table.body[0], [{ text: "Зал", head: true, colSpan: 32, align: "left" }]);
    assert.deepEqual(table.body[3], [{ text: "Вход", head: true, colSpan: 32, align: "left" }]);
    assert.equal(table.landscape, true);
    assert.equal(table.widths.length, 32);
  });

  it("клетки дней — короткие знаки листа; нарушение выделено; пустой день пуст", () => {
    const table = ownJournalExportTable(input("days", hall(), [first, third]));
    const clean = table.body[1];
    assert.deepEqual(text(clean).slice(0, 4), ["Чисто", "+", "", "−"]);
    assert.equal(clean[3].violation, true);
    assert.equal(clean[1].violation, undefined);
    const temperature = table.body[2];
    assert.deepEqual(text(temperature).slice(0, 4), ["Температура, °C", "22", "", "30"]);
    assert.equal(temperature[3].violation, true);
  });

  it("строки «Итог, %» и «Ответственный»: подпись короткая, исправленный день со звёздочкой", () => {
    const table = ownJournalExportTable(input("days", hall(), [first, third]));
    const score = table.body[table.body.length - 2];
    const signer = table.body[table.body.length - 1];
    assert.deepEqual(text(score).slice(0, 4), ["Итог, %", "100", "", "50"]);
    assert.deepEqual(text(signer).slice(0, 4), ["Ответственный", "ИА", "", "ПП*"]);
    assert.equal(score[0].head, true);
    assert.equal(signer[0].head, true);
  });

  it("под таблицей — расшифровка подписей и исправления по дням", () => {
    const table = ownJournalExportTable(input("days", hall(), [first, third]));
    assert.deepEqual(table.notes, [
      "В клетке — ответ последней записи за день; нарушение выделено. Ответственные: ИА — Иванова Анна; ПП — Петров Пётр.",
      "* Исправления: 3-е число — Иванова Анна, 03.12 11:30.",
    ]);
  });

  it("один раздел — без строки раздела; без оценки — без строки «Итог, %»", () => {
    const table = ownJournalExportTable(input("days", fridge(), [record("f", "2026-12-05T05:00:00.000Z", { t: 9 }, {}, fridge())]));
    assert.deepEqual(text(table.body.map((row) => row[0])), ["Температура, °C", "Ответственный"]);
    assert.equal(table.body[0][5].text, "9");
    assert.equal(table.body[0][5].violation, true);
  });
});

describe("файл своего журнала: запрос", () => {
  it("журнал без критериев — пустая таблица", () => {
    const empty: ChecklistDefinition = { description: "", sections: [] };
    assert.deepEqual(ownJournalExportTable(input("rows", empty, [])), { head: [], body: [], widths: [], notes: [], landscape: false });
  });

  it("формат — только xlsx и pdf", () => {
    assert.equal(parseOwnJournalExportFormat("xlsx"), "xlsx");
    assert.equal(parseOwnJournalExportFormat("pdf"), "pdf");
    for (const value of ["csv", "PDF", "", null, undefined]) assert.equal(parseOwnJournalExportFormat(value), null);
  });

  it("адрес файла месяца", () => {
    assert.equal(ownJournalExportPath("j 1", "pdf", "2026-12"), "/api/journals/own/j%201/export?format=pdf&month=2026-12");
  });

  it("имя файла: латиницей для старых клиентов, с названием журнала — для остальных", () => {
    assert.deepEqual(ownJournalExportFileName("Температура: холодильник №1 / кухня", "2026-12", "xlsx"), {
      ascii: "zhurnal-2026-12.xlsx",
      full: "Температура холодильник №1 кухня 2026-12.xlsx",
    });
    assert.deepEqual(ownJournalExportFileName("  ", "2026-11", "pdf"), { ascii: "zhurnal-2026-11.pdf", full: "zhurnal 2026-11.pdf" });
  });
});
