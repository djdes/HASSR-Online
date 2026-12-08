import {
  allChecklistQuestions,
  checklistAnswerProblem,
  checklistAnswersSchema,
  checklistDefinitionSchema,
  type ChecklistAnswer,
  type ChecklistAnswers,
  type ChecklistDefinition,
  type ChecklistQuestion,
} from "./custom-checklists";
import { checklistEvidenceSchema, type ChecklistEvidence } from "./custom-checklist-rules";
import { checklistQuestionResult, validateChecklistRun } from "./custom-checklist-runtime";
import { localMoment, ownJournalAnswerText, type OwnJournalLabels } from "./own-journal-sheet";

/**
 * Запись своего журнала прямо на листе (2026-12-08): какой ввод помещается в
 * клетку, как прочитать набранное, что делать по «сохранить» (сохранить,
 * показать ошибку в клетке или открыть окно), «как в прошлый раз» и кто может
 * исправить сохранённую запись. Чистые функции: без React и без базы.
 */

/** Ввод, который помещается в клетку листа. */
export type InlineControl = "number" | "text" | "yes_no" | "checkbox" | "scale" | "choice";

const CONTROLS: Partial<Record<ChecklistQuestion["type"], InlineControl>> = {
  number: "number",
  text: "text",
  yes_no: "yes_no",
  checkbox: "checkbox",
  scale: "scale",
  choice: "choice",
};

/** null — тип в клетку не помещается (фото, подпись, несколько вариантов, дата и время, пояснение). */
export function inlineControl(question: Pick<ChecklistQuestion, "type">): InlineControl | null {
  return CONTROLS[question.type] ?? null;
}

/** Набранное в клетке: текст поля, выбранное значение, галочка; null и «» — пусто. */
export type InlineRaw = string | boolean | null;

/**
 * Набранное → ответ. Пусто — ответа нет; число понимает запятую; то, что не
 * читается как число, — `invalid` (клетка красная, ничего не сохраняем).
 */
export function parseInlineValue(question: Pick<ChecklistQuestion, "type">, raw: InlineRaw): { answer: ChecklistAnswer | undefined; invalid: boolean } {
  const none = { answer: undefined, invalid: false };
  if (raw === null) return none;
  switch (inlineControl(question)) {
    case "number":
    case "scale": {
      if (typeof raw !== "string") return none;
      const text = raw.trim().replace(/\s+/g, "").replace(",", ".").replace(/^\+/, "").replace(/^−/, "-");
      if (!text) return none;
      const value = /^-?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
      return Number.isFinite(value) ? { answer: value, invalid: false } : { answer: undefined, invalid: true };
    }
    case "text":
      return typeof raw === "string" && raw.trim() ? { answer: raw.trim(), invalid: false } : none;
    case "yes_no":
    case "choice":
      return typeof raw === "string" && raw ? { answer: raw, invalid: false } : none;
    case "checkbox":
      return typeof raw === "boolean" ? { answer: raw, invalid: false } : none;
    default:
      return none;
  }
}

/** Ответ → то, что стоит в клетке ввода (для «как в прошлый раз» и возврата из окна). */
export function inlineRawOf(question: Pick<ChecklistQuestion, "type">, answer: ChecklistAnswer | undefined): InlineRaw {
  if (answer === undefined) return null;
  switch (inlineControl(question)) {
    case "number":
    case "scale":
      return typeof answer === "number" ? String(answer).replace(".", ",") : null;
    case "text":
    case "yes_no":
    case "choice":
      return typeof answer === "string" ? answer : null;
    case "checkbox":
      return typeof answer === "boolean" ? answer : null;
    default:
      return null;
  }
}

/** Нарушает ли значение норму — клетка подсвечивается до сохранения. */
export function inlineViolation(question: ChecklistQuestion, answer: ChecklistAnswer | undefined): boolean {
  return answer !== undefined && checklistQuestionResult(question, answer).violation;
}

export type InlineDialogReason = "comment" | "evidence" | "control";

/**
 * Что делать по «сохранить»:
 * - `save` — запись можно сохранять как есть;
 * - `errors` — ошибки в клетках (пустой обязательный критерий, число вне границ);
 * - `dialog` — клетки заполнены верно, но записи нужно то, чего на листе не
 *   ввести: комментарий, фото или другое подтверждение по логике, либо
 *   обязательный критерий без ввода в клетке.
 */
export type InlinePlan = { kind: "save" } | { kind: "errors"; errors: Record<string, string> } | { kind: "dialog"; reason: InlineDialogReason };

export function inlinePlan(definition: ChecklistDefinition, answers: ChecklistAnswers, evidence: ChecklistEvidence = {}): InlinePlan {
  const problems = validateChecklistRun(definition, answers, evidence, true);
  const keys = Object.keys(problems);
  if (keys.length === 0) return { kind: "save" };
  const questions = new Map(allChecklistQuestions(definition).map((question) => [question.id, question]));
  const errors: Record<string, string> = {};
  let reason: InlineDialogReason | null = null;
  const rank: Record<InlineDialogReason, number> = { comment: 0, evidence: 1, control: 2 };
  const need = (next: InlineDialogReason) => {
    if (reason === null || rank[next] < rank[reason]) reason = next;
  };
  for (const key of keys) {
    const question = questions.get(key);
    if (question) {
      if (inlineControl(question)) errors[key] = problems[key];
      else need("control");
      continue;
    }
    need(key.endsWith(":comment") ? "comment" : "evidence");
  }
  if (Object.keys(errors).length > 0) return { kind: "errors", errors };
  return { kind: "dialog", reason: reason ?? "control" };
}

const REPEATED: ReadonlySet<ChecklistQuestion["type"]> = new Set(["number", "scale", "text", "yes_no", "checkbox", "choice", "multi"]);

/**
 * «Как в прошлый раз»: ответы прошлой записи для критериев, которые остались
 * в журнале с тем же типом и по-прежнему допустимы (вариант не удалён, число в
 * границах). Фото, подписи, дата и время, комментарии и подтверждения не
 * переносятся: они относятся к прошлому разу.
 */
export function repeatAnswers(definition: ChecklistDefinition, previous: { snapshot: unknown; answers: unknown }): ChecklistAnswers {
  const snapshot = checklistDefinitionSchema.safeParse(previous.snapshot);
  const answers = checklistAnswersSchema.safeParse(previous.answers ?? {});
  if (!snapshot.success || !answers.success) return {};
  const before = new Map(allChecklistQuestions(snapshot.data).map((question) => [question.id, question]));
  const result: ChecklistAnswers = {};
  for (const section of definition.sections) {
    if (!section.active) continue;
    for (const category of section.categories) {
      if (!category.active) continue;
      for (const question of category.questions) {
        if (!question.active || !REPEATED.has(question.type) || before.get(question.id)?.type !== question.type) continue;
        const value = answers.data[question.id];
        if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
        if (checklistAnswerProblem(question, value, false) === null) result[question.id] = value;
      }
    }
  }
  return result;
}

/**
 * Кто может исправить сохранённую запись: тот, кто ведёт журналы, — любую;
 * автор — свою в день записи (по часам организации). На следующий день запись
 * уже документ: её правит руководитель.
 */
export function canCorrectRecord(input: {
  manager: boolean;
  userId: string;
  authorId: string | null;
  completedAt: Date | string | null;
  now: Date;
  timeZone: string;
}): boolean {
  if (input.manager) return true;
  if (!input.authorId || input.authorId !== input.userId || !input.completedAt) return false;
  const made = localMoment(input.completedAt, input.timeZone);
  const today = localMoment(input.now, input.timeZone);
  return !!made && !!today && made.year === today.year && made.month === today.month && made.day === today.day;
}

export type AnswerChange = { questionId: string; title: string; before: string; after: string };

/**
 * Что изменилось в записи — для журнала действий: ответы так, как они стоят на
 * листе, и комментарии. Сами фото и подписи не сравниваются по содержимому:
 * у подписи «была / стала», у фото — число.
 */
export function changedAnswers(
  definition: ChecklistDefinition,
  before: { answers: unknown; evidence: unknown },
  after: { answers: ChecklistAnswers; evidence: ChecklistEvidence },
  labels: OwnJournalLabels,
): AnswerChange[] {
  const oldAnswers = checklistAnswersSchema.safeParse(before.answers ?? {});
  const oldEvidence = checklistEvidenceSchema.safeParse(before.evidence ?? {});
  const was = oldAnswers.success ? oldAnswers.data : {};
  const proof = oldEvidence.success ? oldEvidence.data : {};
  const changes: AnswerChange[] = [];
  for (const question of allChecklistQuestions(definition)) {
    if (question.type === "info") continue;
    const same = JSON.stringify(was[question.id] ?? null) === JSON.stringify(after.answers[question.id] ?? null);
    if (!same) {
      changes.push({
        questionId: question.id,
        title: question.title,
        before: ownJournalAnswerText(question, was[question.id], labels),
        after: ownJournalAnswerText(question, after.answers[question.id], labels),
      });
    }
    const oldComment = proof[question.id]?.comment?.trim() ?? "";
    const newComment = after.evidence[question.id]?.comment?.trim() ?? "";
    if (oldComment !== newComment) {
      changes.push({ questionId: `${question.id}:comment`, title: question.title, before: oldComment, after: newComment });
    }
  }
  return changes;
}
