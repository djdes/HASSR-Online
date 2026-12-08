import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type ChecklistDefinition } from "@/lib/custom-checklists";
import { evaluateChecklistRun } from "@/lib/custom-checklist-runtime";
import { newJournalQuestion, newJournalSection } from "@/lib/own-journals";
import {
  OWN_JOURNAL_COMPACT_LABELS,
  daysInMonthKey,
  formatOwnJournalMoment,
  monthKeyOf,
  monthQueryRange,
  ownJournalAnswerText,
  ownJournalColumnGroups,
  ownJournalColumns,
  ownJournalDayGrid,
  ownJournalHasNotes,
  ownJournalHasScore,
  ownJournalRecordRow,
  ownJournalShowsScore,
  parseMonthKey,
  recordsOfMonth,
  sampleJournalAnswers,
  shiftMonthKey,
  signerInitials,
  type OwnJournalLabels,
  type OwnJournalRecord,
} from "@/lib/own-journal-sheet";

const labels: OwnJournalLabels = { yes: "Да", no: "Нет", na: "Н/п", checked: "Да", unchecked: "Нет", signed: "Подписано", photos: (count) => `фото: ${count}` };

function hall(): ChecklistDefinition {
  const sign = { ...newJournalQuestion("yes_no", "q3", "Свет и вывеска работают"), weight: 2 };
  sign.logic = [{ id: "r1", condition: { operator: "eq", value: "no" }, actions: { comment: true, photos: 1 } }];
  const temp = { ...newJournalQuestion("number", "q2", "Температура в зале"), unit: "°C", violation: { operator: "not_between" as const, value: 20, upper: 24 } };
  return {
    description: "",
    sections: [
      newJournalSection("s1", "c1", "Зал", [newJournalQuestion("yes_no", "q1", "Столы и стулья чистые"), temp, { ...newJournalQuestion("info", "q0", "Памятка"), required: false }]),
      newJournalSection("s2", "c2", "Вход и вывеска", [sign]),
    ],
  };
}

function record(id: string, completedAt: string, answers: Record<string, unknown>, evidence: Record<string, unknown> = {}, snapshot: ChecklistDefinition = hall(), who = "Иванова Анна"): OwnJournalRecord {
  return { id, completedAt, completedByName: who, snapshot, answers, evidence };
}

describe("лист своего журнала: столбцы", () => {
  it("столбцы — активные критерии без «Информации», сгруппированы по разделам; единица — в заголовке", () => {
    const groups = ownJournalColumnGroups(hall());
    assert.deepEqual(groups.map((g) => [g.title, g.columns.map((c) => c.title)]), [
      ["Зал", ["Столы и стулья чистые", "Температура в зале, °C"]],
      ["Вход и вывеска", ["Свет и вывеска работают"]],
    ]);
    assert.deepEqual(ownJournalColumns(hall()).map((c) => c.id), ["q1", "q2", "q3"]);
  });

  it("выключенный раздел и выключенный критерий на лист не попадают; раздел без столбцов исчезает", () => {
    const definition = hall();
    definition.sections[1].active = false;
    definition.sections[0].categories[0].questions[0].active = false;
    assert.deepEqual(ownJournalColumns(definition).map((c) => c.id), ["q2"]);
    definition.sections[0].categories[0].questions[1].active = false;
    assert.deepEqual(ownJournalColumnGroups(definition), []);
  });

  it("«Итог, %» нужен при оцениваемых критериях с весом, «Примечание» — когда логика просит комментарий", () => {
    assert.equal(ownJournalHasScore(hall()), true);
    assert.equal(ownJournalHasNotes(hall()), true);
    const plain: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [newJournalQuestion("text", "t", "Замечания"), newJournalQuestion("number", "n", "Вес")])] };
    assert.equal(ownJournalHasScore(plain), false);
    assert.equal(ownJournalHasNotes(plain), false);
    const zero: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [{ ...newJournalQuestion("yes_no", "y", "Чисто"), weight: 0 }])] };
    assert.equal(ownJournalHasScore(zero), false);
  });

  it("«Итог, %» показывается, только когда оценка включена у журнала и в нём есть что считать", () => {
    const plain: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [newJournalQuestion("text", "t", "Замечания")])] };
    assert.equal(ownJournalShowsScore(true, hall()), true);
    // Оценка выключена: веса в структуре остались, но на листе итога нет.
    assert.equal(ownJournalShowsScore(false, hall()), false);
    assert.equal(ownJournalShowsScore(true, plain), false);
    assert.equal(ownJournalShowsScore(false, plain), false);
  });
});

describe("лист своего журнала: ответ в клетке", () => {
  it("каждый тип ответа читается на листе", () => {
    const yesNo = { ...newJournalQuestion("yes_no", "q", "t"), labels: { yes: "Чисто", no: "Грязно", na: "" } };
    assert.equal(ownJournalAnswerText(yesNo, "no", labels), "Грязно");
    assert.equal(ownJournalAnswerText(yesNo, "no", OWN_JOURNAL_COMPACT_LABELS, true), "−");
    assert.equal(ownJournalAnswerText(newJournalQuestion("yes_no", "q", "t"), "na", labels), "Н/п");
    assert.equal(ownJournalAnswerText(newJournalQuestion("checkbox", "q", "t"), false, labels), "Нет");
    assert.equal(ownJournalAnswerText(newJournalQuestion("number", "q", "t"), 22.5, labels), "22,5");
    assert.equal(ownJournalAnswerText(newJournalQuestion("choice", "q", "t", ["Хорошо", "Плохо"]), "2", labels), "Плохо");
    assert.equal(ownJournalAnswerText(newJournalQuestion("multi", "q", "t", ["Хорошо", "Плохо"]), ["1", "2"], labels), "Хорошо, Плохо");
    assert.equal(ownJournalAnswerText(newJournalQuestion("datetime", "q", "t"), "2026-12-07T09:02", labels), "07.12.2026 09:02");
    assert.equal(ownJournalAnswerText(newJournalQuestion("datetime", "q", "t"), "2026-12-07T09:02", labels, true), "09:02");
    assert.equal(ownJournalAnswerText(newJournalQuestion("text", "q", "t"), "  Заменили   лампу ", labels), "Заменили лампу");
    assert.equal(ownJournalAnswerText(newJournalQuestion("text", "q", "t"), "Заменили лампу над входом", labels, true), "Заменил…");
    assert.equal(ownJournalAnswerText(newJournalQuestion("photo", "q", "t"), ["file:aaaaaaaa", "file:bbbbbbbb"], labels), "фото: 2");
    assert.equal(ownJournalAnswerText(newJournalQuestion("signature", "q", "t"), "data:image/png;base64,iVBORw0KGgo=", labels), "Подписано");
  });

  it("пустой ответ — пустая клетка", () => {
    for (const empty of [undefined, "", []] as const) assert.equal(ownJournalAnswerText(newJournalQuestion("text", "q", "t"), empty as never, labels), "");
  });
});

describe("лист своего журнала: запись строкой", () => {
  const columns = ownJournalColumns(hall());

  it("запись без нарушений: клетки, 100 %, без примечания", () => {
    const row = ownJournalRecordRow(columns, record("r1", "2026-12-04T05:40:00.000Z", { q1: "yes", q2: 22, q3: "yes" }), labels);
    assert.deepEqual(row.cells, { q1: { text: "Да", violation: false }, q2: { text: "22", violation: false }, q3: { text: "Да", violation: false } });
    assert.equal(row.percent, 100);
    assert.equal(row.note, "");
    assert.equal(row.violation, false);
    assert.equal(row.signer, "Иванова Анна");
  });

  it("нарушение по критерию с весом 2 — красная клетка, итог 50 %, комментарий и фото в примечании", () => {
    const row = ownJournalRecordRow(columns, record("r2", "2026-12-06T05:50:00.000Z", { q1: "yes", q2: 21, q3: "no" }, { q3: { comment: " Перегорела лампа ", photos: ["file:aaaaaaaa"] } }), labels);
    assert.deepEqual(row.cells.q3, { text: "Нет", violation: true });
    assert.equal(row.percent, 50);
    assert.equal(row.note, "Перегорела лампа. фото: 1");
    assert.equal(row.violation, true);
  });

  it("число вне нормы — нарушение и минус его вес", () => {
    const row = ownJournalRecordRow(columns, record("r3", "2026-12-06T05:50:00.000Z", { q1: "yes", q2: 27, q3: "yes" }), labels);
    assert.deepEqual(row.cells.q2, { text: "27", violation: true });
    assert.equal(row.percent, 75);
  });

  it("запись по старой структуре: нового столбца тогда не было — клетка пуста; удалённый столбец строку не ломает", () => {
    const old = hall();
    old.sections[1].categories[0].questions = [];
    const row = ownJournalRecordRow(columns, record("r4", "2026-12-01T05:00:00.000Z", { q1: "no", q2: 22 }, {}, old), labels);
    assert.equal(row.cells.q3, undefined);
    assert.deepEqual(row.cells.q1, { text: "Нет", violation: true });
    // Сейчас в журнале остался один столбец — строка считается по нему.
    const narrow = ownJournalRecordRow(columns.slice(1, 2), record("r5", "2026-12-01T05:00:00.000Z", { q1: "yes", q2: 22, q3: "yes" }), labels);
    assert.deepEqual(Object.keys(narrow.cells), ["q2"]);
    assert.equal(narrow.percent, 100);
  });

  it("записанный итог записи важнее пересчёта; испорченный снимок — пустая строка, а не ошибка", () => {
    const answers = { q1: "yes", q2: 22, q3: "yes" };
    const recorded = evaluateChecklistRun(hall(), answers);
    recorded.score = { earned: 1, possible: 4 };
    const row = ownJournalRecordRow(columns, { ...record("r6", "2026-12-01T05:00:00.000Z", answers), result: recorded }, labels);
    assert.equal(row.percent, 25);
    const broken = ownJournalRecordRow(columns, { ...record("r7", "2026-12-01T05:00:00.000Z", answers), snapshot: { nope: true } }, labels);
    assert.deepEqual(broken.cells, {});
    assert.equal(broken.percent, null);
  });

  it("журнал без оцениваемых критериев — итога нет", () => {
    const plain: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [newJournalQuestion("text", "t", "Замечания")])] };
    const row = ownJournalRecordRow(ownJournalColumns(plain), record("r8", "2026-12-01T05:00:00.000Z", { t: "Всё в порядке" }, {}, plain), labels);
    assert.equal(row.percent, null);
    assert.equal(row.cells.t.text, "Всё в порядке");
  });
});

describe("лист своего журнала: месяц и дни", () => {
  it("месяц считается в часовом поясе организации: 31-е в 23:30 по Москве остаётся в декабре", () => {
    assert.equal(monthKeyOf("2026-12-31T20:30:00.000Z", "Europe/Moscow"), "2026-12");
    assert.equal(monthKeyOf("2026-12-31T21:30:00.000Z", "Europe/Moscow"), "2027-01");
    assert.equal(monthKeyOf("2026-12-31T21:30:00.000Z", "Asia/Tashkent"), "2027-01");
    assert.equal(formatOwnJournalMoment("2026-12-31T20:30:00.000Z", "Europe/Moscow"), "31.12 23:30");
    assert.equal(formatOwnJournalMoment("not a date", "Europe/Moscow"), "");
    // Неизвестный пояс не роняет страницу — берётся московский.
    assert.equal(monthKeyOf("2026-12-31T20:30:00.000Z", "Mars/Olympus"), "2026-12");
  });

  it("ключ месяца: разбор, сдвиг через год, число дней, запас в запросе", () => {
    assert.deepEqual(parseMonthKey("2026-12"), { year: 2026, month: 12 });
    for (const bad of ["2026-13", "26-12", "", null, "2026-12-01"]) assert.equal(parseMonthKey(bad), null);
    assert.equal(shiftMonthKey("2026-12", 1), "2027-01");
    assert.equal(shiftMonthKey("2027-01", -1), "2026-12");
    assert.equal(daysInMonthKey("2026-02"), 28);
    assert.equal(daysInMonthKey("2028-02"), 29);
    const range = monthQueryRange("2026-12");
    assert.equal(range?.from.toISOString(), "2026-11-30T00:00:00.000Z");
    assert.equal(range?.to.toISOString(), "2027-01-02T00:00:00.000Z");
    assert.equal(monthQueryRange("nope"), null);
  });

  it("записи месяца отбираются по местной дате и идут по времени", () => {
    const records = [
      { id: "b", completedAt: "2026-12-31T20:30:00.000Z" },
      { id: "c", completedAt: "2026-12-31T21:30:00.000Z" },
      { id: "a", completedAt: "2026-11-30T21:10:00.000Z" },
    ];
    assert.deepEqual(recordsOfMonth(records, "2026-12", "Europe/Moscow").map((r) => r.id), ["a", "b"]);
  });

  it("сетка по дням: за день — последняя запись, подписи без совпадений, расшифровка под листом", () => {
    const columns = ownJournalColumns(hall());
    const rows = [
      record("r1", "2026-12-04T05:40:00.000Z", { q1: "yes", q2: 22, q3: "yes" }),
      record("r2", "2026-12-04T15:00:00.000Z", { q1: "no", q2: 22, q3: "yes" }, {}, hall(), "Игнатов Артём"),
      record("r3", "2026-12-06T05:50:00.000Z", { q1: "yes", q2: 21, q3: "no" }, { q3: { comment: "Лампа", photos: ["file:aaaaaaaa"] } }),
      record("r4", "2026-11-30T05:50:00.000Z", { q1: "yes", q2: 21, q3: "yes" }),
    ].map((item) => ownJournalRecordRow(columns, item, OWN_JOURNAL_COMPACT_LABELS, true));
    const grid = ownJournalDayGrid(columns, rows, "2026-12", "Europe/Moscow");
    assert.equal(grid.days.length, 31);
    assert.deepEqual(grid.cells.q1[4], { text: "−", violation: true });
    assert.deepEqual(grid.cells.q3[6], { text: "−", violation: true });
    assert.equal(grid.cells.q1[5], undefined);
    assert.equal(grid.percent[4], 75);
    assert.equal(grid.percent[6], 50);
    assert.equal(grid.signers[4], "ИА");
    assert.equal(grid.signers[6], "ИА2");
    assert.deepEqual(grid.legend, [{ mark: "ИА", name: "Игнатов Артём" }, { mark: "ИА2", name: "Иванова Анна" }]);
    // Ноябрьская запись в декабрьскую сетку не попала.
    assert.equal(Object.keys(grid.signers).length, 2);
  });

  it("подпись: первые буквы имени и фамилии", () => {
    assert.equal(signerInitials("Кузнецова Дарья Олеговна"), "КД");
    assert.equal(signerInitials("  "), "—");
  });

  it("журнал без записей и без столбцов — пустая сетка", () => {
    const grid = ownJournalDayGrid([], [], "2026-02", "Europe/Moscow");
    assert.equal(grid.days.length, 28);
    assert.deepEqual(grid.cells, {});
    assert.deepEqual(grid.legend, []);
  });
});

describe("пример для живого листа конструктора", () => {
  it("ответы примера не дают нарушений и ложатся в клетки", () => {
    const definition = hall();
    const answers = sampleJournalAnswers(definition, "2026-12-07T10:30");
    assert.equal(answers.q2, 22);
    assert.equal(evaluateChecklistRun(definition, answers).violations.length, 0);
    const row = ownJournalRecordRow(
      ownJournalColumns(definition),
      { id: "sample", completedAt: "2026-12-07T07:30:00.000Z", completedByName: "Иванов И.", snapshot: definition, answers, evidence: {} },
      labels,
    );
    assert.equal(row.cells.q1.text, "Да");
    assert.equal(row.cells.q2.text, "22");
    assert.equal(row.violation, false);
    assert.equal(row.percent, 100);
  });

  it("норма с одной границей — пример на границе, без нормы — в допустимом диапазоне", () => {
    const from = { ...newJournalQuestion("number", "n1", "От"), violation: { operator: "lt" as const, value: 65 } };
    const plain = newJournalQuestion("number", "n2", "Без нормы");
    const list = { ...newJournalQuestion("choice", "c1", "Список") };
    list.options = [
      { value: "bad", label: "Плохо", score: 0, violation: true },
      { value: "ok", label: "Хорошо", score: 1 },
    ];
    const definition: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [from, plain, list])] };
    const answers = sampleJournalAnswers(definition, "2026-12-07T10:30");
    assert.equal(answers.n1, 65);
    assert.equal(answers.n2, 1);
    assert.equal(answers.c1, "ok");
    assert.equal(evaluateChecklistRun(definition, answers).violations.length, 0);
  });
});
