import { z } from "zod";
import { allChecklistQuestions, type ChecklistDefinition, type ChecklistQuestion } from "./custom-checklists";
import type { ChecklistCondition, ChecklistRule } from "./custom-checklist-rules";
import { editChecklistStructure, repairChecklistReferences } from "./custom-checklist-structure";

/**
 * «Свои журналы» (2026-12-07): журнал, который человек собирает сам и ведёт на
 * листе А4. Хранится как `ChecklistTemplate` с `kind = "journal"`: структура,
 * веса и логика — движка чек-листов, записи — завершённые проверки.
 *
 * Здесь чистая логика без БД и React: вид листа, структура в два уровня
 * (раздел → критерий), перестановки для перетаскивания, точки.
 */
export const CHECKLIST_KIND = "checklist";
export const OWN_JOURNAL_KIND = "journal";

/** «rows» — запись строкой, критерии столбцами; «days» — критерии строками, дни месяца столбцами. */
export const OWN_JOURNAL_FORMS = ["rows", "days"] as const;
export type OwnJournalForm = (typeof OWN_JOURNAL_FORMS)[number];

export const ownJournalSheetSchema = z
  .object({
    form: z.enum(OWN_JOURNAL_FORMS).default("rows"),
    /** Строка «Периодичность контроля» в шапке листа. */
    frequency: z.string().trim().max(200).default(""),
    /** Точки, где журнал ведётся; пусто — на всех, включая будущие. */
    buildingIds: z.array(z.string().min(1).max(100)).max(500).default([]),
    /** «Оценивать в баллах». Без поля — журнал сделан до этой настройки: оценка в нём была всегда. */
    scoring: z.boolean().optional(),
    /** «Кто заполняет»: должности; пусто — все, у кого есть доступ к журналу. */
    positionIds: z.array(z.string().min(1).max(100)).max(200).default([]),
    /** «Показывать проверяющим». Без поля — показывать. */
    inspector: z.boolean().optional(),
  })
  .strict();
export type OwnJournalSheet = z.infer<typeof ownJournalSheetSchema>;

/** Включена ли оценка в баллах: вес критериев в конструкторе и «Итог, %» на листе. */
export function ownJournalScoring(sheet: Pick<OwnJournalSheet, "scoring">): boolean {
  return sheet.scoring !== false;
}

/** Лист из БД: испорченное или пустое значение — лист по умолчанию, а не ошибка страницы. */
export function parseOwnJournalSheet(raw: unknown): OwnJournalSheet {
  const parsed = ownJournalSheetSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { form: "rows", frequency: "", buildingIds: [], positionIds: [] };
}

/**
 * Лист для записи в базу: только заданные настройки, чтобы «без поля» и дальше
 * означало «как было до настройки».
 */
export function storedOwnJournalSheet(sheet: OwnJournalSheet): Record<string, string | boolean | string[]> {
  return {
    form: sheet.form,
    frequency: sheet.frequency,
    buildingIds: sheet.buildingIds,
    ...(sheet.scoring === undefined ? {} : { scoring: sheet.scoring }),
    ...(sheet.positionIds.length === 0 ? {} : { positionIds: sheet.positionIds }),
    ...(sheet.inspector === undefined ? {} : { inspector: sheet.inspector }),
  };
}

/** Блоки палитры: с оценкой (идут в «Итог, %») и без оценки. */
export const OWN_JOURNAL_SCORED_TYPES = ["yes_no", "scale", "choice", "multi", "number", "checkbox", "datetime"] as const;
export const OWN_JOURNAL_PLAIN_TYPES = ["photo", "text", "info", "signature"] as const;
type QuestionType = ChecklistQuestion["type"];

export function isScoredJournalType(type: QuestionType): boolean {
  return (OWN_JOURNAL_SCORED_TYPES as readonly string[]).includes(type);
}

export function newJournalQuestion(
  type: QuestionType,
  id: string,
  title: string,
  optionLabels: readonly [string, string] = ["Вариант 1", "Вариант 2"],
): ChecklistQuestion {
  const scored = isScoredJournalType(type);
  return {
    id,
    title,
    description: "",
    type,
    active: true,
    required: scored,
    weight: scored ? 1 : 0,
    min: type === "scale" ? 1 : type === "number" ? -1000 : 0,
    max: type === "scale" ? 5 : type === "number" ? 100000 : 10,
    options:
      type === "choice" || type === "multi"
        ? [
            { value: "1", label: optionLabels[0], score: 1 },
            { value: "2", label: optionLabels[1], score: 0 },
          ]
        : [],
  };
}

type Section = ChecklistDefinition["sections"][number];

/** Раздел журнала: одна служебная категория, человеку она не видна. */
export function newJournalSection(id: string, categoryId: string, title: string, questions: ChecklistQuestion[] = []): Section {
  return { id, title, active: true, categories: [{ id: categoryId, title, active: true, questions }] };
}

export function emptyJournalDefinition(uid: () => string, titles: { section: string; question: string }): ChecklistDefinition {
  return {
    description: "",
    sections: [newJournalSection(uid(), uid(), titles.section, [newJournalQuestion("yes_no", uid(), titles.question)])],
  };
}

/** У каждого раздела ровно одна категория, без повторов и строк из данных. */
export function isJournalDefinition(definition: ChecklistDefinition): boolean {
  return definition.sections.every(
    (section) => section.categories.length === 1 && !section.categories[0].repeatable && !section.categories[0].rowsSource,
  );
}

/**
 * Чек-лист → журнал. Раздел с одной категорией остаётся разделом; раздел с
 * несколькими раскладывается: каждая категория — свой раздел «Раздел — Категория».
 * Повторяемые категории и строки из данных журналу не нужны — снимаются.
 */
export function journalDefinitionFromChecklist(definition: ChecklistDefinition, uid: () => string): ChecklistDefinition {
  const sections: Section[] = [];
  for (const section of definition.sections) {
    if (section.categories.length === 0) {
      sections.push(newJournalSection(section.id, uid(), section.title));
      continue;
    }
    section.categories.forEach((category, index) => {
      const single = section.categories.length === 1;
      const title = single ? section.title : `${section.title} — ${category.title}`.slice(0, 200);
      sections.push({
        id: index === 0 ? section.id : uid(),
        title,
        active: section.active && category.active,
        categories: [{ id: category.id, title, active: true, questions: structuredClone(category.questions) }],
      });
    });
  }
  return repairChecklistReferences({ ...definition, sections });
}

export type JournalSectionView = { id: string; title: string; active: boolean; questions: ChecklistQuestion[] };

/** Разделы с критериями одним списком — так журнал видит человек. */
export function journalSections(definition: ChecklistDefinition): JournalSectionView[] {
  return definition.sections.map((section) => ({
    id: section.id,
    title: section.title,
    active: section.active,
    questions: section.categories.flatMap((category) => category.questions),
  }));
}

export function findJournalQuestion(definition: ChecklistDefinition, id: string): ChecklistQuestion | undefined {
  return allChecklistQuestions(definition).find((question) => question.id === id);
}

export function journalSectionOf(definition: ChecklistDefinition, questionId: string): string | undefined {
  return definition.sections.find((section) =>
    section.categories.some((category) => category.questions.some((question) => question.id === questionId)),
  )?.id;
}

/** Куда вставить критерий: в раздел перед `beforeId`; null — в конец раздела. */
export type JournalPlace = { sectionId: string; beforeId: string | null };

function placeQuestion(definition: ChecklistDefinition, question: ChecklistQuestion, place: JournalPlace): ChecklistDefinition | null {
  const section = definition.sections.find((entry) => entry.id === place.sectionId);
  if (!section) return null;
  // Раздел без категории (такого журнал не создаёт, но чужие данные бывают) — заводим служебную.
  if (section.categories.length === 0) section.categories.push({ id: `${section.id}-c`, title: section.title, active: true, questions: [] });
  for (const category of section.categories) {
    const index = place.beforeId ? category.questions.findIndex((entry) => entry.id === place.beforeId) : -1;
    if (index >= 0) {
      category.questions.splice(index, 0, question);
      return definition;
    }
  }
  section.categories[section.categories.length - 1].questions.push(question);
  return definition;
}

/** Новый критерий из палитры. Неизвестный раздел — определение не меняется. */
export function insertJournalQuestion(definition: ChecklistDefinition, question: ChecklistQuestion, place: JournalPlace): ChecklistDefinition {
  const next = placeQuestion(structuredClone(definition), question, place);
  return next ? repairChecklistReferences(next) : definition;
}

/**
 * Перетащить критерий. Условие показа, которое после переноса смотрело бы на
 * вопрос ниже себя, снимается (`repairChecklistReferences`) — висящих условий нет.
 */
export function moveJournalQuestion(definition: ChecklistDefinition, questionId: string, place: JournalPlace): ChecklistDefinition {
  if (place.beforeId === questionId) return definition;
  const next = structuredClone(definition);
  let moved: ChecklistQuestion | undefined;
  for (const section of next.sections) {
    for (const category of section.categories) {
      const index = category.questions.findIndex((entry) => entry.id === questionId);
      if (index >= 0) [moved] = category.questions.splice(index, 1);
    }
  }
  if (!moved) return definition;
  const placed = placeQuestion(next, moved, place);
  return placed ? repairChecklistReferences(placed) : definition;
}

/** Новый раздел перед `beforeSectionId`; null — в конец. */
export function insertJournalSection(definition: ChecklistDefinition, section: Section, beforeSectionId: string | null): ChecklistDefinition {
  const next = structuredClone(definition);
  const index = beforeSectionId ? next.sections.findIndex((entry) => entry.id === beforeSectionId) : -1;
  if (index >= 0) next.sections.splice(index, 0, section);
  else next.sections.push(section);
  return next;
}

export function moveJournalSection(definition: ChecklistDefinition, sectionId: string, beforeSectionId: string | null): ChecklistDefinition {
  if (beforeSectionId === sectionId) return definition;
  const next = structuredClone(definition);
  const from = next.sections.findIndex((entry) => entry.id === sectionId);
  if (from < 0) return definition;
  const [moved] = next.sections.splice(from, 1);
  const index = beforeSectionId ? next.sections.findIndex((entry) => entry.id === beforeSectionId) : -1;
  if (index >= 0) next.sections.splice(index, 0, moved);
  else next.sections.push(moved);
  return repairChecklistReferences(next);
}

/** Название раздела; служебная категория переименовывается вместе с ним. */
export function renameJournalSection(definition: ChecklistDefinition, sectionId: string, title: string): ChecklistDefinition {
  return {
    ...definition,
    sections: definition.sections.map((section) =>
      section.id === sectionId
        ? { ...section, title, categories: section.categories.map((category, index) => (index === 0 ? { ...category, title } : category)) }
        : section,
    ),
  };
}

export function patchJournalQuestion(definition: ChecklistDefinition, questionId: string, patch: Partial<ChecklistQuestion>): ChecklistDefinition {
  return {
    ...definition,
    sections: definition.sections.map((section) => ({
      ...section,
      categories: section.categories.map((category) => ({
        ...category,
        questions: category.questions.map((question) => (question.id === questionId ? { ...question, ...patch } : question)),
      })),
    })),
  };
}

/** Последний раздел не удаляется: журнал без раздела сохранить нельзя. */
export function removeJournalSection(definition: ChecklistDefinition, sectionId: string): ChecklistDefinition {
  if (definition.sections.length <= 1) return definition;
  return editChecklistStructure(definition, "section", sectionId, "delete", () => "");
}

export function removeJournalQuestion(definition: ChecklistDefinition, questionId: string): ChecklistDefinition {
  return editChecklistStructure(definition, "question", questionId, "delete", () => "");
}

export function duplicateJournalQuestion(definition: ChecklistDefinition, questionId: string, uid: () => string): ChecklistDefinition {
  return editChecklistStructure(definition, "question", questionId, "copy", uid);
}

/** Сосед критерия в общем порядке — для кнопок «выше / ниже» (замена перетаскиванию с клавиатуры). */
export function stepJournalQuestion(definition: ChecklistDefinition, questionId: string, direction: "up" | "down"): ChecklistDefinition {
  const sections = journalSections(definition);
  const sectionIndex = sections.findIndex((section) => section.questions.some((question) => question.id === questionId));
  if (sectionIndex < 0) return definition;
  const list = sections[sectionIndex].questions;
  const index = list.findIndex((question) => question.id === questionId);
  if (direction === "up") {
    if (index > 0) return moveJournalQuestion(definition, questionId, { sectionId: sections[sectionIndex].id, beforeId: list[index - 1].id });
    if (sectionIndex === 0) return definition;
    return moveJournalQuestion(definition, questionId, { sectionId: sections[sectionIndex - 1].id, beforeId: null });
  }
  if (index < list.length - 1) {
    return moveJournalQuestion(definition, questionId, { sectionId: sections[sectionIndex].id, beforeId: list[index + 2]?.id ?? null });
  }
  if (sectionIndex === sections.length - 1) return definition;
  const below = sections[sectionIndex + 1];
  return moveJournalQuestion(definition, questionId, { sectionId: below.id, beforeId: below.questions[0]?.id ?? null });
}

// ------------------------------------------------------------- норма и быстрая логика

/**
 * «Плохой» ответ критерия — на него вешаются быстрые действия (комментарий,
 * фото, остановка). У «Да / Нет» это «Нет», у чек-бокса — «не отмечен», у числа
 * и даты — выход за норму, у списка — первый вариант, помеченный нарушением.
 * null — плохого ответа нет: сначала задайте норму или отметьте вариант.
 */
export function badAnswerCondition(question: ChecklistQuestion): ChecklistCondition | null {
  switch (question.type) {
    case "yes_no":
      return question.violation ?? { operator: "eq", value: "no" };
    case "checkbox":
      return question.violation ?? { operator: "unchecked" };
    case "number":
    case "scale":
    case "datetime":
      return question.violation ?? null;
    case "choice":
    case "multi": {
      const bad = question.options.find((option) => option.violation);
      return bad ? { operator: "eq", value: bad.value } : null;
    }
    default:
      return null;
  }
}

function sameCondition(a: ChecklistCondition, b: ChecklistCondition): boolean {
  return a.operator === b.operator && a.value === b.value && a.upper === b.upper;
}

/** Правило быстрой логики: то, чьё условие совпадает с плохим ответом. */
export function quickRule(question: ChecklistQuestion): ChecklistRule | undefined {
  const condition = badAnswerCondition(question);
  return condition ? question.logic?.find((rule) => sameCondition(rule.condition, condition)) : undefined;
}

export type QuickAction = "comment" | "photo" | "stop";

export function quickActionOn(question: ChecklistQuestion, action: QuickAction): boolean {
  const actions = quickRule(question)?.actions;
  if (!actions) return false;
  return action === "comment" ? actions.comment === true : action === "photo" ? (actions.photos ?? 0) > 0 : actions.stop === true;
}

function ruleIsEmpty(rule: ChecklistRule): boolean {
  const a = rule.actions;
  return !a.comment && !a.photos && !a.videos && !a.audios && !a.barcode && !a.location && !a.violation && !a.critical && !a.stop && !a.zeroScore;
}

/**
 * Включить или выключить быстрое действие на плохой ответ. Возвращает новую
 * `logic` критерия (undefined — правил не осталось). «Остановить проверку» —
 * это критическое нарушение с досрочным завершением: так требует движок.
 */
export function setQuickAction(question: ChecklistQuestion, action: QuickAction, on: boolean, uid: () => string): ChecklistRule[] | undefined {
  const condition = badAnswerCondition(question);
  if (!condition) return question.logic;
  const current = quickRule(question);
  const rule: ChecklistRule = current ? structuredClone(current) : { id: uid(), condition, actions: {} };
  if (action === "comment") rule.actions.comment = on;
  if (action === "photo") rule.actions.photos = on ? Math.max(1, rule.actions.photos ?? 0) : 0;
  if (action === "stop") {
    rule.actions.stop = on;
    rule.actions.critical = on;
    if (!on) rule.actions.zeroScore = false;
  }
  const rest = (question.logic ?? []).filter((entry) => entry.id !== rule.id);
  const logic = ruleIsEmpty(rule) ? rest : current ? (question.logic ?? []).map((entry) => (entry.id === rule.id ? rule : entry)) : [...rest, rule];
  return logic.length ? logic : undefined;
}

/**
 * Норма числа: «от … до …». Обе границы — «вне диапазона — нарушение», одна —
 * «меньше» или «больше», ни одной — нормы нет. Быстрое правило переезжает на
 * новое условие; без нормы оно снимается (плохого ответа больше нет).
 */
export function setJournalNorm(
  question: ChecklistQuestion,
  from: number | null,
  to: number | null,
): Pick<ChecklistQuestion, "violation" | "logic"> {
  const violation: ChecklistCondition | undefined =
    from !== null && to !== null
      ? { operator: "not_between", value: Math.min(from, to), upper: Math.max(from, to) }
      : from !== null
        ? { operator: "lt", value: from }
        : to !== null
          ? { operator: "gt", value: to }
          : undefined;
  const quick = quickRule(question);
  const rest = (question.logic ?? []).filter((rule) => rule !== quick);
  const logic = quick && violation ? (question.logic ?? []).map((rule) => (rule === quick ? { ...rule, condition: violation } : rule)) : rest;
  return { violation, logic: logic.length ? logic : undefined };
}

/** Границы нормы обратно в поля «от» и «до». */
export function journalNorm(question: ChecklistQuestion): { from: number | null; to: number | null } {
  const v = question.violation;
  if (!v) return { from: null, to: null };
  const num = (value: unknown) => (typeof value === "number" ? value : null);
  if (v.operator === "not_between") return { from: num(v.value), to: num(v.upper) };
  if (v.operator === "lt") return { from: num(v.value), to: null };
  if (v.operator === "gt") return { from: null, to: num(v.value) };
  return { from: null, to: null };
}

// ------------------------------------------------------------- точки

/** Ведётся ли журнал на точке. `buildingId = null` — журналы организации не делятся по точкам. */
export function ownJournalOnPoint(sheet: Pick<OwnJournalSheet, "buildingIds">, buildingId: string | null): boolean {
  return buildingId === null || sheet.buildingIds.length === 0 || sheet.buildingIds.includes(buildingId);
}

/** Виден ли журнал человеку: `points = null` — вся организация, иначе его точки. */
export function ownJournalInArea(sheet: Pick<OwnJournalSheet, "buildingIds">, points: readonly string[] | null): boolean {
  return points === null || sheet.buildingIds.length === 0 || sheet.buildingIds.some((id) => points.includes(id));
}

/**
 * Добавить или убрать журнал точке. Возвращает новый список точек (пусто — «на
 * всех») или null, если убрать нельзя: журнал должен вестись хотя бы на одной
 * точке — совсем убрать его можно только в архив.
 */
export function planOwnJournalPoint(
  sheet: Pick<OwnJournalSheet, "buildingIds">,
  allBuildingIds: readonly string[],
  buildingId: string,
  enabled: boolean,
): string[] | null {
  if (!allBuildingIds.includes(buildingId)) return null;
  const known = sheet.buildingIds.filter((id) => allBuildingIds.includes(id));
  const current = new Set(known.length ? known : allBuildingIds);
  if (enabled) current.add(buildingId);
  else current.delete(buildingId);
  if (current.size === 0) return null;
  return current.size === allBuildingIds.length ? [] : allBuildingIds.filter((id) => current.has(id));
}

export const OWN_JOURNAL_FOREIGN_POINT = "Это не ваша точка — её ведёт руководство компании";
export const OWN_JOURNAL_NEEDS_POINT = "Журнал должен вестись хотя бы на одной точке";
export type OwnJournalPointsPlan = { ok: true; buildingIds: string[] } | { ok: false; error: string };

/**
 * Точки журнала при создании и правке. Человек меняет только свои точки
 * (`mineIds`): те, что журнал уже вёл вне его области, остаются как были, чужая
 * точка в запросе — отказ. Пустой запрос — «на всех моих точках». В ответе
 * `[]` — журнал на всех точках организации.
 */
export function planOwnJournalPoints(
  allIds: readonly string[],
  mineIds: readonly string[],
  requested: readonly string[],
  previous: readonly string[] | null,
): OwnJournalPointsPlan {
  const mine = new Set(mineIds.filter((id) => allIds.includes(id)));
  const before = previous === null ? [] : previous.length === 0 ? [...allIds] : previous.filter((id) => allIds.includes(id));
  const kept = before.filter((id) => !mine.has(id));
  const asked = [...new Set(requested)].filter((id) => allIds.includes(id));
  if (asked.some((id) => !mine.has(id) && !kept.includes(id))) return { ok: false, error: OWN_JOURNAL_FOREIGN_POINT };
  const chosen = asked.length ? asked.filter((id) => mine.has(id)) : [...mine];
  const next = new Set([...kept, ...chosen]);
  if (next.size === 0) return { ok: false, error: OWN_JOURNAL_NEEDS_POINT };
  return { ok: true, buildingIds: next.size === allIds.length ? [] : allIds.filter((id) => next.has(id)) };
}

/** Журнал целиком в области человека — только такой он может убрать в архив. */
export function ownJournalWithinArea(sheet: Pick<OwnJournalSheet, "buildingIds">, allIds: readonly string[], mineIds: readonly string[]): boolean {
  const points = sheet.buildingIds.length ? sheet.buildingIds.filter((id) => allIds.includes(id)) : allIds;
  return points.every((id) => mineIds.includes(id));
}

// ------------------------------------------- кто заполняет и проверяющие

/** Кто открывает журнал: ведущий журналы (`journals.manage`) или сотрудник со своей должностью. */
export type OwnJournalViewer = { manager: boolean; positionId: string | null };

/**
 * «Кто заполняет» (2026-12-08): без должностей журнал ведут все, у кого есть
 * доступ; с должностями — только они. Тех, кто ведёт журналы, настройка не
 * ограничивает: им журнал собирать и проверять.
 */
export function ownJournalFillAllowed(sheet: Pick<OwnJournalSheet, "positionIds">, viewer: OwnJournalViewer): boolean {
  if (viewer.manager || sheet.positionIds.length === 0) return true;
  return viewer.positionId !== null && sheet.positionIds.includes(viewer.positionId);
}

/**
 * Должности журнала при сохранении: только существующие в организации, без
 * повторов, в порядке справочника. Выбраны все — это не ограничение, но список
 * хранится как выбран: новая должность в него сама не попадает.
 */
export function planOwnJournalPositions(requested: readonly string[], organizationPositionIds: readonly string[]): string[] {
  const chosen = new Set(requested);
  return organizationPositionIds.filter((id) => chosen.has(id));
}

/**
 * Показывать ли журнал проверяющему («Пришла проверка»): настройка листа не
 * выключена и журнал ведётся на точке ссылки (`pointId = null` — ссылка на всю
 * организацию).
 */
export function ownJournalForInspector(sheet: Pick<OwnJournalSheet, "buildingIds" | "inspector">, pointId: string | null): boolean {
  return sheet.inspector !== false && ownJournalOnPoint(sheet, pointId);
}
