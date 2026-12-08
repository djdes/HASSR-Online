import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checklistDefinitionSchema, type ChecklistDefinition } from "@/lib/custom-checklists";
import {
  badAnswerCondition,
  duplicateJournalQuestion,
  emptyJournalDefinition,
  insertJournalQuestion,
  insertJournalSection,
  isJournalDefinition,
  journalDefinitionFromChecklist,
  journalNorm,
  journalSections,
  moveJournalQuestion,
  moveJournalSection,
  newJournalQuestion,
  newJournalSection,
  ownJournalFillAllowed,
  ownJournalForInspector,
  ownJournalInArea,
  ownJournalOnPoint,
  ownJournalScoring,
  parseOwnJournalSheet,
  ownJournalWithinArea,
  planOwnJournalPoint,
  planOwnJournalPoints,
  planOwnJournalPositions,
  storedOwnJournalSheet,
  quickActionOn,
  removeJournalSection,
  renameJournalSection,
  setJournalNorm,
  setQuickAction,
  stepJournalQuestion,
} from "@/lib/own-journals";

let counter = 0;
const uid = () => `id${++counter}`;
const order = (definition: ChecklistDefinition) => journalSections(definition).map((section) => `${section.title}:${section.questions.map((q) => q.id).join(",")}`);

function sample(): ChecklistDefinition {
  return {
    description: "",
    sections: [
      newJournalSection("s1", "c1", "Зал", [newJournalQuestion("yes_no", "q1", "Столы чистые"), newJournalQuestion("number", "q2", "Температура")]),
      newJournalSection("s2", "c2", "Вход", [newJournalQuestion("yes_no", "q3", "Вывеска работает")]),
    ],
  };
}

describe("свой журнал: лист", () => {
  it("испорченный лист из БД — лист по умолчанию", () => {
    assert.deepEqual(parseOwnJournalSheet(null), { form: "rows", frequency: "", buildingIds: [], positionIds: [] });
    assert.deepEqual(parseOwnJournalSheet({ form: "weird" }), { form: "rows", frequency: "", buildingIds: [], positionIds: [] });
    assert.deepEqual(parseOwnJournalSheet({ form: "days", frequency: " Ежедневно ", buildingIds: ["b1"] }), {
      form: "days",
      frequency: "Ежедневно",
      buildingIds: ["b1"],
      positionIds: [],
    });
  });

  it("оценка в баллах: журнал до настройки оценивается, как раньше; выключенная — выключена", () => {
    // Лист, сохранённый до появления настройки: поля нет — оценка есть.
    assert.equal(ownJournalScoring(parseOwnJournalSheet({ form: "rows" })), true);
    assert.equal(ownJournalScoring(parseOwnJournalSheet({ form: "rows", scoring: true })), true);
    assert.equal(ownJournalScoring(parseOwnJournalSheet({ form: "rows", scoring: false })), false);
    assert.equal(parseOwnJournalSheet({ form: "days", scoring: false }).scoring, false);
  });
});

describe("свой журнал: структура в два уровня", () => {
  it("пустой журнал проходит проверку движка: один раздел, один критерий", () => {
    const definition = emptyJournalDefinition(uid, { section: "Основное", question: "Новый критерий" });
    assert.equal(checklistDefinitionSchema.safeParse(definition).success, true);
    assert.equal(isJournalDefinition(definition), true);
    assert.equal(journalSections(definition)[0].questions.length, 1);
  });

  it("блоки палитры дают критерии, которые принимает движок", () => {
    for (const type of ["yes_no", "scale", "choice", "multi", "number", "checkbox", "datetime", "photo", "text", "info", "signature"] as const) {
      const definition: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [newJournalQuestion(type, "q", "Критерий")])] };
      assert.equal(checklistDefinitionSchema.safeParse(definition).success, true, type);
    }
    assert.equal(newJournalQuestion("yes_no", "q", "t").weight, 1);
    assert.equal(newJournalQuestion("text", "q", "t").weight, 0);
    assert.equal(newJournalQuestion("choice", "q", "t", ["Хорошо", "Плохо"]).options[1].label, "Плохо");
  });

  it("чек-лист с несколькими категориями раскладывается в разделы «Раздел — Категория»", () => {
    const checklist: ChecklistDefinition = {
      description: "",
      sections: [
        {
          id: "s1", title: "Кухня", active: true,
          categories: [
            { id: "c1", title: "Плита", active: true, repeatable: true, questions: [newJournalQuestion("yes_no", "q1", "Чистая")] },
            { id: "c2", title: "Мойка", active: false, questions: [newJournalQuestion("yes_no", "q2", "Сухая")] },
          ],
        },
        { id: "s2", title: "Склад", active: true, categories: [{ id: "c3", title: "Общее", active: true, questions: [newJournalQuestion("number", "q3", "Температура")] }] },
      ],
    };
    const journal = journalDefinitionFromChecklist(checklist, uid);
    assert.equal(isJournalDefinition(journal), true);
    assert.deepEqual(journalSections(journal).map((s) => [s.title, s.active]), [["Кухня — Плита", true], ["Кухня — Мойка", false], ["Склад", true]]);
    assert.equal(journal.sections[0].id, "s1");
    assert.equal(journal.sections[0].categories[0].repeatable, undefined);
    assert.equal(checklistDefinitionSchema.safeParse(journal).success, true);
  });

  it("критерий из палитры встаёт перед указанным или в конец раздела", () => {
    const fresh = newJournalQuestion("text", "q9", "Комментарий");
    assert.deepEqual(order(insertJournalQuestion(sample(), fresh, { sectionId: "s1", beforeId: "q2" })), ["Зал:q1,q9,q2", "Вход:q3"]);
    assert.deepEqual(order(insertJournalQuestion(sample(), fresh, { sectionId: "s2", beforeId: null })), ["Зал:q1,q2", "Вход:q3,q9"]);
    // Неизвестный раздел — ничего не меняется.
    assert.deepEqual(order(insertJournalQuestion(sample(), fresh, { sectionId: "nope", beforeId: null })), ["Зал:q1,q2", "Вход:q3"]);
  });

  it("критерий перетаскивается внутри раздела и между разделами", () => {
    assert.deepEqual(order(moveJournalQuestion(sample(), "q2", { sectionId: "s1", beforeId: "q1" })), ["Зал:q2,q1", "Вход:q3"]);
    assert.deepEqual(order(moveJournalQuestion(sample(), "q1", { sectionId: "s2", beforeId: "q3" })), ["Зал:q2", "Вход:q1,q3"]);
    assert.deepEqual(order(moveJournalQuestion(sample(), "q1", { sectionId: "s2", beforeId: null })), ["Зал:q2", "Вход:q3,q1"]);
    // Бросили на самого себя — порядок прежний.
    const same = sample();
    assert.equal(moveJournalQuestion(same, "q1", { sectionId: "s1", beforeId: "q1" }), same);
  });

  it("критерий, перетащенный выше вопроса, от которого зависит его показ, теряет условие", () => {
    const definition = sample();
    definition.sections[1].categories[0].questions[0].showIf = { questionId: "q1", operator: "eq", value: "no" };
    assert.equal(checklistDefinitionSchema.safeParse(definition).success, true);
    const moved = moveJournalQuestion(definition, "q3", { sectionId: "s1", beforeId: "q1" });
    assert.deepEqual(order(moved), ["Зал:q3,q1,q2", "Вход:"]);
    assert.equal(journalSections(moved)[0].questions[0].showIf, undefined);
    assert.equal(checklistDefinitionSchema.safeParse(moved).success, true);
    // Перенос ниже родителя условие сохраняет.
    const kept = moveJournalQuestion(definition, "q3", { sectionId: "s1", beforeId: null });
    assert.deepEqual(journalSections(kept)[0].questions[2].showIf, { questionId: "q1", operator: "eq", value: "no" });
  });

  it("кнопки «выше / ниже» переносят критерий и через границу раздела", () => {
    assert.deepEqual(order(stepJournalQuestion(sample(), "q1", "down")), ["Зал:q2,q1", "Вход:q3"]);
    assert.deepEqual(order(stepJournalQuestion(sample(), "q2", "down")), ["Зал:q1", "Вход:q2,q3"]);
    assert.deepEqual(order(stepJournalQuestion(sample(), "q3", "up")), ["Зал:q1,q2,q3", "Вход:"]);
    assert.deepEqual(order(stepJournalQuestion(sample(), "q1", "up")), ["Зал:q1,q2", "Вход:q3"]);
    assert.deepEqual(order(stepJournalQuestion(sample(), "q3", "down")), ["Зал:q1,q2", "Вход:q3"]);
  });

  it("разделы добавляются, переставляются и переименовываются вместе со служебной категорией", () => {
    const added = insertJournalSection(sample(), newJournalSection("s3", "c3", "Кухня"), "s2");
    assert.deepEqual(journalSections(added).map((s) => s.title), ["Зал", "Кухня", "Вход"]);
    assert.deepEqual(journalSections(moveJournalSection(sample(), "s2", "s1")).map((s) => s.title), ["Вход", "Зал"]);
    assert.deepEqual(journalSections(moveJournalSection(sample(), "s1", null)).map((s) => s.title), ["Вход", "Зал"]);
    const renamed = renameJournalSection(sample(), "s1", "Торговый зал");
    assert.equal(renamed.sections[0].title, "Торговый зал");
    assert.equal(renamed.sections[0].categories[0].title, "Торговый зал");
  });

  it("последний раздел не удаляется, копия критерия получает новый идентификатор", () => {
    const single: ChecklistDefinition = { description: "", sections: [sample().sections[0]] };
    assert.equal(removeJournalSection(single, "s1"), single);
    assert.deepEqual(journalSections(removeJournalSection(sample(), "s1")).map((s) => s.title), ["Вход"]);
    const copied = duplicateJournalQuestion(sample(), "q1", uid);
    const ids = journalSections(copied)[0].questions.map((q) => q.id);
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
    assert.equal(ids[0], "q1");
  });
});

describe("свой журнал: норма и быстрая логика", () => {
  it("плохой ответ: «Нет», пустой чек-бокс, выход за норму, вариант-нарушение", () => {
    assert.deepEqual(badAnswerCondition(newJournalQuestion("yes_no", "q", "t")), { operator: "eq", value: "no" });
    assert.deepEqual(badAnswerCondition(newJournalQuestion("checkbox", "q", "t")), { operator: "unchecked" });
    assert.equal(badAnswerCondition(newJournalQuestion("number", "q", "t")), null);
    assert.equal(badAnswerCondition(newJournalQuestion("text", "q", "t")), null);
    const choice = newJournalQuestion("choice", "q", "t");
    assert.equal(badAnswerCondition(choice), null);
    choice.options[1].violation = true;
    assert.deepEqual(badAnswerCondition(choice), { operator: "eq", value: "2" });
  });

  it("быстрые действия включаются и выключаются; правило без действий исчезает", () => {
    let question = newJournalQuestion("yes_no", "q", "Вывеска работает");
    question = { ...question, logic: setQuickAction(question, "comment", true, uid) };
    question = { ...question, logic: setQuickAction(question, "photo", true, uid) };
    assert.equal(question.logic?.length, 1);
    assert.deepEqual(question.logic?.[0].actions, { comment: true, photos: 1 });
    assert.equal(quickActionOn(question, "comment"), true);
    assert.equal(quickActionOn(question, "stop"), false);
    question = { ...question, logic: setQuickAction(question, "stop", true, uid) };
    assert.equal(question.logic?.[0].actions.critical, true);
    const definition: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [question])] };
    assert.equal(checklistDefinitionSchema.safeParse(definition).success, true);
    question = { ...question, logic: setQuickAction(question, "stop", false, uid) };
    question = { ...question, logic: setQuickAction(question, "photo", false, uid) };
    question = { ...question, logic: setQuickAction(question, "comment", false, uid) };
    assert.equal(question.logic, undefined);
  });

  it("быстрое действие не трогает чужие правила и не включается без плохого ответа", () => {
    const other = { id: "manual", condition: { operator: "eq" as const, value: "yes" }, actions: { comment: true } };
    const question = { ...newJournalQuestion("yes_no", "q", "t"), logic: [other] };
    const logic = setQuickAction(question, "photo", true, uid);
    assert.equal(logic?.length, 2);
    assert.deepEqual(logic?.[0], other);
    const number = newJournalQuestion("number", "n", "Температура");
    assert.equal(setQuickAction(number, "comment", true, uid), undefined);
  });

  it("норма числа: диапазон, одна граница, без нормы; быстрое правило переезжает за нормой", () => {
    let question = newJournalQuestion("number", "q", "Температура");
    question = { ...question, ...setJournalNorm(question, 24, 20) };
    assert.deepEqual(question.violation, { operator: "not_between", value: 20, upper: 24 });
    assert.deepEqual(journalNorm(question), { from: 20, to: 24 });
    question = { ...question, logic: setQuickAction(question, "comment", true, uid) };
    question = { ...question, ...setJournalNorm(question, 18, null) };
    assert.deepEqual(question.violation, { operator: "lt", value: 18 });
    assert.deepEqual(question.logic?.[0].condition, { operator: "lt", value: 18 });
    assert.deepEqual(journalNorm(question), { from: 18, to: null });
    const definition: ChecklistDefinition = { description: "", sections: [newJournalSection("s", "c", "Раздел", [question])] };
    assert.equal(checklistDefinitionSchema.safeParse(definition).success, true);
    question = { ...question, ...setJournalNorm(question, null, null) };
    assert.equal(question.violation, undefined);
    assert.equal(question.logic, undefined);
    assert.deepEqual(journalNorm({ ...question, ...setJournalNorm(question, null, 6) }), { from: null, to: 6 });
  });
});

describe("свой журнал: точки", () => {
  const all = ["b1", "b2", "b3"];
  const sheet = (buildingIds: string[]) => ({ form: "rows" as const, frequency: "", buildingIds });

  it("пустой список — журнал на всех точках", () => {
    assert.equal(ownJournalOnPoint(sheet([]), "b2"), true);
    assert.equal(ownJournalOnPoint(sheet(["b1"]), "b2"), false);
    assert.equal(ownJournalOnPoint(sheet(["b1"]), null), true);
    assert.equal(ownJournalInArea(sheet(["b1"]), null), true);
    assert.equal(ownJournalInArea(sheet(["b1"]), ["b2"]), false);
    assert.equal(ownJournalInArea(sheet(["b1", "b2"]), ["b2"]), true);
    assert.equal(ownJournalInArea(sheet([]), ["b2"]), true);
  });

  it("убрать точку у журнала «на всех» — остаются остальные; вернуть — снова «на всех»", () => {
    assert.deepEqual(planOwnJournalPoint(sheet([]), all, "b2", false), ["b1", "b3"]);
    assert.deepEqual(planOwnJournalPoint(sheet(["b1", "b3"]), all, "b2", true), []);
    assert.deepEqual(planOwnJournalPoint(sheet(["b1"]), all, "b3", true), ["b1", "b3"]);
  });

  it("последнюю точку убрать нельзя, чужая точка не принимается, удалённые точки забываются", () => {
    assert.equal(planOwnJournalPoint(sheet(["b1"]), all, "b1", false), null);
    assert.equal(planOwnJournalPoint(sheet([]), all, "nope", true), null);
    assert.deepEqual(planOwnJournalPoint(sheet(["gone", "b1"]), all, "b2", true), ["b1", "b2"]);
  });
});

describe("точки журнала при создании и правке", () => {
  const all = ["a", "b", "c"];

  it("руководство компании: пустой запрос — на всех точках", () => {
    assert.deepEqual(planOwnJournalPoints(all, all, [], null), { ok: true, buildingIds: [] });
    assert.deepEqual(planOwnJournalPoints(all, all, ["b"], null), { ok: true, buildingIds: ["b"] });
    assert.deepEqual(planOwnJournalPoints(all, all, ["c", "a", "b"], ["a"]), { ok: true, buildingIds: [] });
  });

  it("руководитель точки создаёт журнал только на своих точках", () => {
    assert.deepEqual(planOwnJournalPoints(all, ["b"], [], null), { ok: true, buildingIds: ["b"] });
    assert.equal(planOwnJournalPoints(all, ["b"], ["a"], null).ok, false);
  });

  it("правка руководителем точки не снимает журнал с чужих точек", () => {
    // Журнал вёлся на всех точках: пустой запрос оставляет его на всех.
    assert.deepEqual(planOwnJournalPoints(all, ["b"], [], []), { ok: true, buildingIds: [] });
    // Журнал на «a» и «b»: руководитель «b» и «c» оставляет только «c» — «a» остаётся.
    assert.deepEqual(planOwnJournalPoints(all, ["b", "c"], ["c"], ["a", "b"]), { ok: true, buildingIds: ["a", "c"] });
    // Чужая точка, на которой журнал уже есть, в запросе не мешает.
    assert.deepEqual(planOwnJournalPoints(all, ["b"], ["a", "b"], ["a"]), { ok: true, buildingIds: ["a", "b"] });
  });

  it("удалённая точка из старого списка не считается", () => {
    assert.deepEqual(planOwnJournalPoints(all, all, ["a"], ["zzz"]), { ok: true, buildingIds: ["a"] });
  });

  it("журнал без единой точки не сохраняется", () => {
    assert.equal(planOwnJournalPoints(all, [], [], null).ok, false);
  });

  it("в архив — только журнал целиком в своей области", () => {
    assert.equal(ownJournalWithinArea({ buildingIds: [] }, all, all), true);
    assert.equal(ownJournalWithinArea({ buildingIds: [] }, all, ["b"]), false);
    assert.equal(ownJournalWithinArea({ buildingIds: ["b"] }, all, ["b"]), true);
    assert.equal(ownJournalWithinArea({ buildingIds: ["a", "b"] }, all, ["b"]), false);
  });
});

describe("свой журнал: кто заполняет", () => {
  const cook = { manager: false, positionId: "cook" };
  const cleaner = { manager: false, positionId: "cleaner" };
  const nobody = { manager: false, positionId: null };
  const manager = { manager: true, positionId: null };

  it("без должностей журнал ведут все, у кого есть доступ", () => {
    const sheet = parseOwnJournalSheet({ form: "rows" });
    for (const viewer of [cook, cleaner, nobody, manager]) assert.equal(ownJournalFillAllowed(sheet, viewer), true);
  });

  it("с должностями — только они; человек без должности журнал не ведёт", () => {
    const sheet = parseOwnJournalSheet({ form: "rows", positionIds: ["cook"] });
    assert.equal(ownJournalFillAllowed(sheet, cook), true);
    assert.equal(ownJournalFillAllowed(sheet, cleaner), false);
    assert.equal(ownJournalFillAllowed(sheet, nobody), false);
  });

  it("того, кто ведёт журналы, настройка не ограничивает", () => {
    assert.equal(ownJournalFillAllowed({ positionIds: ["cook"] }, manager), true);
    assert.equal(ownJournalFillAllowed({ positionIds: ["cook"] }, { manager: true, positionId: "cleaner" }), true);
  });

  it("при сохранении остаются существующие должности, без повторов, в порядке справочника", () => {
    const organization = ["chef", "cook", "cleaner"];
    assert.deepEqual(planOwnJournalPositions(["cleaner", "gone", "cook", "cook"], organization), ["cook", "cleaner"]);
    assert.deepEqual(planOwnJournalPositions([], organization), []);
    assert.deepEqual(planOwnJournalPositions(["gone"], organization), []);
    // Выбраны все — список хранится: новая должность в него сама не попадёт.
    assert.deepEqual(planOwnJournalPositions(["cleaner", "cook", "chef"], organization), organization);
  });

  it("в базу лист уходит без незаданных настроек: «без поля» и дальше значит «как было»", () => {
    assert.deepEqual(storedOwnJournalSheet(parseOwnJournalSheet({ form: "days", frequency: "Ежедневно" })), { form: "days", frequency: "Ежедневно", buildingIds: [] });
    assert.deepEqual(
      storedOwnJournalSheet(parseOwnJournalSheet({ form: "rows", buildingIds: ["b"], scoring: false, positionIds: ["cook"], inspector: false })),
      { form: "rows", frequency: "", buildingIds: ["b"], scoring: false, positionIds: ["cook"], inspector: false },
    );
    // Сохранённый лист читается обратно тем же.
    const stored = storedOwnJournalSheet(parseOwnJournalSheet({ form: "rows", positionIds: ["cook"], inspector: true }));
    assert.deepEqual(parseOwnJournalSheet(stored), { form: "rows", frequency: "", buildingIds: [], positionIds: ["cook"], inspector: true });
  });
});

describe("свой журнал: проверяющие", () => {
  it("журнал показывается проверяющим, пока настройку не выключили", () => {
    assert.equal(ownJournalForInspector(parseOwnJournalSheet({ form: "rows" }), null), true);
    assert.equal(ownJournalForInspector(parseOwnJournalSheet({ form: "rows", inspector: true }), null), true);
    assert.equal(ownJournalForInspector(parseOwnJournalSheet({ form: "rows", inspector: false }), null), false);
  });

  it("по ссылке точки — журналы этой точки и журналы всех точек", () => {
    const everywhere = parseOwnJournalSheet({ form: "rows" });
    const onA = parseOwnJournalSheet({ form: "rows", buildingIds: ["a"] });
    assert.equal(ownJournalForInspector(everywhere, "a"), true);
    assert.equal(ownJournalForInspector(onA, "a"), true);
    assert.equal(ownJournalForInspector(onA, "b"), false);
    // Ссылка на всю организацию — все журналы, кроме скрытых.
    assert.equal(ownJournalForInspector(onA, null), true);
    assert.equal(ownJournalForInspector({ buildingIds: ["a"], inspector: false }, "a"), false);
  });
});
