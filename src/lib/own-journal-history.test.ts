import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HISTORY_LIMIT, HISTORY_MERGE_MS, historyPush, historyRedo, historyStart, historyTag, historyUndo } from "./own-journal-history";

type Doc = { title: string; scoring: boolean; sections: { id: string; title: string; questions: { id: string; title: string; weight: number }[] }[] };

const doc = (patch: Partial<Doc> = {}): Doc => ({
  title: "Журнал",
  scoring: false,
  sections: [{ id: "s1", title: "Раздел", questions: [{ id: "q1", title: "Температура", weight: 1 }] }],
  ...patch,
});

describe("история конструктора: какое поле изменилось", () => {
  it("текст или число одного поля — это набор, у него есть метка", () => {
    assert.equal(historyTag(doc(), doc({ title: "Журнал 2" })), ".title");
    const weight = doc();
    weight.sections[0].questions[0].weight = 12;
    assert.equal(historyTag(doc(), weight), ".sections.0.questions.0.weight");
  });

  it("несколько полей сразу (раздел и его скрытая категория) — тоже набор", () => {
    const before = { sections: [{ title: "А", categories: [{ title: "А" }] }] };
    const after = { sections: [{ title: "Аб", categories: [{ title: "Аб" }] }] };
    assert.equal(historyTag(before, after), ".sections.0.title|.sections.0.categories.0.title");
  });

  it("переключатель, добавление, удаление, смена типа и идентификатора — отдельный шаг", () => {
    assert.equal(historyTag(doc(), doc({ scoring: true })), null);
    const added = doc();
    added.sections[0].questions.push({ id: "q2", title: "Дверь", weight: 1 });
    assert.equal(historyTag(doc(), added), null);
    assert.equal(historyTag({ type: "number" }, { type: "text" }), null);
    assert.equal(historyTag({ id: "a" }, { id: "b" }), null);
    assert.equal(historyTag({ norm: undefined }, { norm: { value: 2 } }), null);
    assert.equal(historyTag(doc(), doc()), null);
  });

  it("слишком много полей сразу — не набор", () => {
    const before = { a: "1", b: "1", c: "1", d: "1", e: "1" };
    const after = { a: "2", b: "2", c: "2", d: "2", e: "2" };
    assert.equal(historyTag(before, after), null);
  });
});

describe("история конструктора: шаги", () => {
  it("каждое изменение — шаг, отмена и возврат идут по ним", () => {
    let history = historyStart(doc());
    history = historyPush(history, doc({ scoring: true }), 1000);
    history = historyPush(history, doc({ scoring: true, title: "Новый" }), 5000);
    assert.equal(history.past.length, 2);
    history = historyUndo(history);
    assert.deepEqual(history.present, doc({ scoring: true }));
    history = historyUndo(history);
    assert.deepEqual(history.present, doc());
    assert.equal(historyUndo(history), history);
    history = historyRedo(history);
    history = historyRedo(history);
    assert.deepEqual(history.present, doc({ scoring: true, title: "Новый" }));
    assert.equal(historyRedo(history), history);
  });

  it("набор в одном поле без паузы — один шаг, после паузы — новый", () => {
    let history = historyStart(doc());
    history = historyPush(history, doc({ title: "Ж" }), 1000);
    history = historyPush(history, doc({ title: "Жу" }), 1300);
    history = historyPush(history, doc({ title: "Жур" }), 1300 + HISTORY_MERGE_MS);
    assert.equal(history.past.length, 1);
    history = historyPush(history, doc({ title: "Журн" }), 1300 + 2 * HISTORY_MERGE_MS + 1);
    assert.equal(history.past.length, 2);
    history = historyUndo(history);
    assert.equal(history.present.title, "Жур");
    history = historyUndo(history);
    assert.equal(history.present.title, "Журнал");
  });

  it("набор в другом поле и набор после отмены — новый шаг", () => {
    let history = historyStart(doc());
    history = historyPush(history, doc({ title: "А" }), 1000);
    const other = doc({ title: "А" });
    other.sections[0].title = "Б";
    history = historyPush(history, other, 1100);
    assert.equal(history.past.length, 2);
    history = historyUndo(history);
    history = historyPush(history, doc({ title: "Аб" }), 1200);
    assert.equal(history.past.length, 2);
    assert.equal(history.future.length, 0);
  });

  it("новое изменение после отмены стирает возврат; то же состояние шагом не считается", () => {
    let history = historyStart(doc());
    history = historyPush(history, doc({ scoring: true }), 1000);
    history = historyUndo(history);
    assert.equal(history.future.length, 1);
    assert.equal(historyPush(history, doc(), 2000), history);
    history = historyPush(history, doc({ title: "Другой" }), 3000);
    assert.equal(history.future.length, 0);
  });

  it("история не длиннее предела", () => {
    let history = historyStart(doc());
    for (let index = 0; index < HISTORY_LIMIT + 20; index += 1) history = historyPush(history, doc({ scoring: index % 2 === 0, title: `Журнал ${index}` }), index * 5000);
    assert.equal(history.past.length, HISTORY_LIMIT);
  });
});
