import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChecklistDefinition, ChecklistQuestion } from "./custom-checklists";
import { newJournalQuestion, newJournalSection, setJournalNorm, setQuickAction } from "./own-journals";
import { OWN_JOURNAL_COMPACT_LABELS } from "./own-journal-sheet";
import { canCorrectRecord, changedAnswers, inlineControl, inlinePlan, inlineRawOf, inlineViolation, parseInlineValue, repeatAnswers } from "./own-journal-inline";

const q = (type: ChecklistQuestion["type"], id: string, patch: Partial<ChecklistQuestion> = {}): ChecklistQuestion => ({ ...newJournalQuestion(type, id, `Критерий ${id}`), ...patch });
const journal = (...questions: ChecklistQuestion[]): ChecklistDefinition => ({ description: "", sections: [newJournalSection("sec", "cat", "Раздел", questions)] });
let n = 0;
const uid = () => `r${++n}`;

describe("запись на листе: какой ввод помещается в клетку", () => {
  it("число, текст, да/нет, галочка, шкала и один вариант — в клетке; остальное — в окне", () => {
    assert.deepEqual(
      (["number", "text", "yes_no", "checkbox", "scale", "choice"] as const).map((type) => inlineControl({ type })),
      ["number", "text", "yes_no", "checkbox", "scale", "choice"],
    );
    for (const type of ["photo", "signature", "multi", "datetime", "info"] as const) assert.equal(inlineControl({ type }), null, type);
  });
});

describe("запись на листе: набранное в клетке", () => {
  it("число понимает запятую, пробелы и знак; пусто — ответа нет", () => {
    assert.deepEqual(parseInlineValue({ type: "number" }, "4,5"), { answer: 4.5, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "number" }, " -18 "), { answer: -18, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "number" }, "−2"), { answer: -2, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "number" }, "1 250"), { answer: 1250, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "number" }, ""), { answer: undefined, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "number" }, null), { answer: undefined, invalid: false });
  });

  it("не число — ошибка в клетке, а не ноль", () => {
    for (const raw of ["abc", "4,5,6", "1e3", "--2", ","]) assert.deepEqual(parseInlineValue({ type: "number" }, raw), { answer: undefined, invalid: true }, raw);
  });

  it("текст обрезает пробелы, выбор и галочка идут как есть", () => {
    assert.deepEqual(parseInlineValue({ type: "text" }, "  вымыли  "), { answer: "вымыли", invalid: false });
    assert.deepEqual(parseInlineValue({ type: "text" }, "   "), { answer: undefined, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "yes_no" }, "no"), { answer: "no", invalid: false });
    assert.deepEqual(parseInlineValue({ type: "choice" }, ""), { answer: undefined, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "checkbox" }, false), { answer: false, invalid: false });
    assert.deepEqual(parseInlineValue({ type: "photo" }, "file:abcdefgh"), { answer: undefined, invalid: false });
  });

  it("ответ обратно в клетку: число с запятой, остальное как есть", () => {
    assert.equal(inlineRawOf({ type: "number" }, 4.5), "4,5");
    assert.equal(inlineRawOf({ type: "yes_no" }, "yes"), "yes");
    assert.equal(inlineRawOf({ type: "checkbox" }, false), false);
    assert.equal(inlineRawOf({ type: "text" }, undefined), null);
    assert.equal(inlineRawOf({ type: "multi" }, ["1"]), null);
  });

  it("значение вне нормы подсвечивается до сохранения", () => {
    const temp = q("number", "t");
    const withNorm = { ...temp, ...setJournalNorm(temp, 2, 6) };
    assert.equal(inlineViolation(withNorm, 9), true);
    assert.equal(inlineViolation(withNorm, 4), false);
    assert.equal(inlineViolation(withNorm, undefined), false);
    assert.equal(inlineViolation(q("yes_no", "d"), "no"), true);
  });
});

describe("запись на листе: что делать по «сохранить»", () => {
  const temp = q("number", "t");
  const door = q("yes_no", "d");

  it("всё заполнено — сохраняем", () => {
    assert.deepEqual(inlinePlan(journal(temp, door, q("text", "n")), { t: 4, d: "yes" }), { kind: "save" });
  });

  it("пустой обязательный критерий и число вне границ — ошибка в клетке", () => {
    const empty = inlinePlan(journal(temp, door), { t: 4 });
    assert.equal(empty.kind, "errors");
    assert.deepEqual(Object.keys(empty.kind === "errors" ? empty.errors : {}), ["d"]);
    const range = inlinePlan(journal(temp, door), { t: 999999, d: "yes" });
    assert.deepEqual(Object.keys(range.kind === "errors" ? range.errors : {}), ["t"]);
  });

  it("логика просит комментарий — окно, причина «комментарий»", () => {
    const strict = { ...door, logic: setQuickAction(door, "comment", true, uid) };
    assert.deepEqual(inlinePlan(journal(temp, strict), { t: 4, d: "no" }), { kind: "dialog", reason: "comment" });
    assert.deepEqual(inlinePlan(journal(temp, strict), { t: 4, d: "yes" }), { kind: "save" });
    // Комментарий уже есть (вернулись из окна) — сохраняем.
    assert.deepEqual(inlinePlan(journal(temp, strict), { t: 4, d: "no" }, { d: { comment: "Закрыли" } }), { kind: "save" });
  });

  it("логика просит фото — окно, причина «подтверждение»", () => {
    const strict = { ...door, logic: setQuickAction(door, "photo", true, uid) };
    assert.deepEqual(inlinePlan(journal(temp, strict), { t: 4, d: "no" }), { kind: "dialog", reason: "evidence" });
  });

  it("обязательный критерий без ввода в клетке — окно, но сначала ошибки клеток", () => {
    const photo = q("photo", "p", { required: true });
    assert.deepEqual(inlinePlan(journal(temp, photo), { t: 4 }), { kind: "dialog", reason: "control" });
    const both = inlinePlan(journal(temp, door, photo), { t: 4 });
    assert.equal(both.kind, "errors");
  });
});

describe("запись на листе: «как в прошлый раз»", () => {
  const options = q("choice", "c");
  const now = journal(q("number", "t"), q("yes_no", "d"), q("text", "n"), options, q("multi", "m"), q("photo", "p"), q("signature", "s"), q("datetime", "w"));

  it("переносит число, да/нет, текст и варианты; фото, подпись и время — нет", () => {
    const previous = { snapshot: now, answers: { t: 4, d: "yes", n: "чисто", c: "1", m: ["1", "2"], p: ["file:abcdefgh"], s: "data:image/png;base64,iVBORw0KGgo", w: "2026-12-07T10:00" } };
    assert.deepEqual(repeatAnswers(now, previous), { t: 4, d: "yes", n: "чисто", c: "1", m: ["1", "2"] });
  });

  it("критерий сменил тип, удалён вариант или число вышло за границы — не переносится", () => {
    const before = journal(q("text", "t"), q("yes_no", "d"), { ...options, options: [...options.options, { value: "9", label: "Старый", score: 1 }] }, q("number", "x"));
    const previous = { snapshot: before, answers: { t: "тепло", d: "no", c: "9", x: 5 } };
    const current = journal(q("number", "t"), q("yes_no", "d"), options, q("number", "x", { min: 10, max: 20 }));
    assert.deepEqual(repeatAnswers(current, previous), { d: "no" });
  });

  it("выключенный критерий и битая прошлая запись дают пусто", () => {
    assert.deepEqual(repeatAnswers(journal(q("number", "t", { active: false })), { snapshot: journal(q("number", "t")), answers: { t: 4 } }), {});
    assert.deepEqual(repeatAnswers(now, { snapshot: null, answers: { t: 4 } }), {});
    assert.deepEqual(repeatAnswers(now, { snapshot: now, answers: "oops" }), {});
  });
});

describe("запись на листе: кто может исправить запись", () => {
  const made = "2026-12-08T05:30:00.000Z"; // 08:30 по Москве
  const base = { userId: "cook", authorId: "cook", completedAt: made, timeZone: "Europe/Moscow" };

  it("тот, кто ведёт журналы, — любую запись", () => {
    assert.equal(canCorrectRecord({ ...base, manager: true, userId: "boss", now: new Date("2027-01-01T00:00:00Z") }), true);
  });

  it("автор — свою в день записи по часам организации", () => {
    assert.equal(canCorrectRecord({ ...base, manager: false, now: new Date("2026-12-08T20:59:00Z") }), true); // 23:59
    assert.equal(canCorrectRecord({ ...base, manager: false, now: new Date("2026-12-08T21:00:00Z") }), false); // 00:00 следующего дня
    // Владивосток: та же минута — уже 9 декабря по местным часам, запись сделана 8-го в 15:30.
    assert.equal(canCorrectRecord({ ...base, manager: false, timeZone: "Asia/Vladivostok", now: new Date("2026-12-08T13:59:00Z") }), true);
    assert.equal(canCorrectRecord({ ...base, manager: false, timeZone: "Asia/Vladivostok", now: new Date("2026-12-08T14:00:00Z") }), false);
  });

  it("чужую запись и запись без автора сотрудник не правит", () => {
    assert.equal(canCorrectRecord({ ...base, manager: false, userId: "other", now: new Date(made) }), false);
    assert.equal(canCorrectRecord({ ...base, manager: false, authorId: null, now: new Date(made) }), false);
    assert.equal(canCorrectRecord({ ...base, manager: false, completedAt: null, now: new Date(made) }), false);
  });
});

describe("запись на листе: что изменилось при исправлении", () => {
  const definition = journal(q("number", "t"), q("yes_no", "d"), q("text", "n"), q("info", "i"));

  it("перечисляет изменённые ответы так, как они стоят на листе, и комментарии", () => {
    const changes = changedAnswers(
      definition,
      { answers: { t: 9, d: "no", n: "чисто" }, evidence: { d: { comment: "Открыта" } } },
      { answers: { t: 4.5, d: "no", n: "чисто" }, evidence: { d: { comment: "Закрыли" } } },
      OWN_JOURNAL_COMPACT_LABELS,
    );
    assert.deepEqual(changes, [
      { questionId: "t", title: "Критерий t", before: "9", after: "4,5" },
      { questionId: "d:comment", title: "Критерий d", before: "Открыта", after: "Закрыли" },
    ]);
  });

  it("ничего не изменилось — пусто; убранный ответ виден как пустая строка", () => {
    assert.deepEqual(changedAnswers(definition, { answers: { t: 4 }, evidence: {} }, { answers: { t: 4 }, evidence: {} }, OWN_JOURNAL_COMPACT_LABELS), []);
    assert.deepEqual(changedAnswers(definition, { answers: { t: 4, n: "было" }, evidence: {} }, { answers: { t: 4 }, evidence: {} }, OWN_JOURNAL_COMPACT_LABELS), [
      { questionId: "n", title: "Критерий n", before: "было", after: "" },
    ]);
  });
});
