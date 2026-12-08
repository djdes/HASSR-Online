import {
  allChecklistQuestions,
  checklistAnswersSchema,
  checklistDefinitionSchema,
  type ChecklistAnswer,
  type ChecklistAnswers,
  type ChecklistDefinition,
  type ChecklistQuestion,
} from "./custom-checklists";
import { checklistEvidenceSchema } from "./custom-checklist-rules";
import { resolveChecklistResult } from "./custom-checklist-runtime";

/**
 * Лист своего журнала (2026-12-07): какие столбцы даёт структура, как запись
 * ложится строкой и как месяц раскладывается по дням. Чистые функции — один и
 * тот же расчёт рисует предпросмотр в конструкторе и страницу журнала.
 */
export type OwnJournalColumn = {
  id: string;
  title: string;
  type: ChecklistQuestion["type"];
  sectionId: string;
  sectionTitle: string;
};
export type OwnJournalColumnGroup = { sectionId: string; title: string; columns: OwnJournalColumn[] };

/** Столбцы листа: активные критерии, кроме «Информации» (она — подсказка заполняющему). */
export function ownJournalColumnGroups(definition: ChecklistDefinition): OwnJournalColumnGroup[] {
  return definition.sections
    .filter((section) => section.active)
    .map((section) => ({
      sectionId: section.id,
      title: section.title,
      columns: section.categories
        .filter((category) => category.active)
        .flatMap((category) => category.questions)
        .filter((question) => question.active && question.type !== "info")
        .map((question) => ({
          id: question.id,
          title: question.unit ? `${question.title}, ${question.unit}` : question.title,
          type: question.type,
          sectionId: section.id,
          sectionTitle: section.title,
        })),
    }))
    .filter((group) => group.columns.length > 0);
}

export function ownJournalColumns(definition: ChecklistDefinition): OwnJournalColumn[] {
  return ownJournalColumnGroups(definition).flatMap((group) => group.columns);
}

function activeQuestions(definition: ChecklistDefinition): ChecklistQuestion[] {
  return definition.sections
    .filter((section) => section.active)
    .flatMap((section) => section.categories.filter((category) => category.active).flatMap((category) => category.questions))
    .filter((question) => question.active);
}

/** Есть ли что считать в «Итог, %»: критерий с оценкой и ненулевым весом. */
export function ownJournalHasScore(definition: ChecklistDefinition): boolean {
  return activeQuestions(definition).some((question) => {
    const weighted = question.weight > 0 || question.options.some((option) => (option.points ?? 0) > 0) || !!question.answerPoints;
    if (!weighted) return false;
    if (["yes_no", "checkbox", "scale", "choice", "multi"].includes(question.type)) return true;
    return ["number", "datetime"].includes(question.type) && !!question.violation;
  });
}

/** Показывать ли «Итог, %»: оценка включена у журнала и в нём есть что считать. */
export function ownJournalShowsScore(scoring: boolean, definition: ChecklistDefinition): boolean {
  return scoring && ownJournalHasScore(definition);
}

/** Нужен ли столбец «Примечание»: логика хотя бы одного критерия просит комментарий. */
export function ownJournalHasNotes(definition: ChecklistDefinition): boolean {
  return activeQuestions(definition).some((question) => question.logic?.some((rule) => rule.actions.comment));
}

export type OwnJournalLabels = {
  yes: string;
  no: string;
  na: string;
  checked: string;
  unchecked: string;
  signed: string;
  photos: (count: number) => string;
};

/** Короткие знаки для листа «По дням»: в клетку дня слово не помещается. */
export const OWN_JOURNAL_COMPACT_LABELS: OwnJournalLabels = {
  yes: "+",
  no: "−",
  na: "н/п",
  checked: "+",
  unchecked: "−",
  signed: "✓",
  photos: (count) => (count > 1 ? `✓${count}` : "✓"),
};

function shortText(value: string, limit: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Ответ в клетке листа. `compact` — лист «По дням»: без своих подписей ответов, текст обрезан. */
export function ownJournalAnswerText(
  question: ChecklistQuestion,
  answer: ChecklistAnswer | undefined,
  labels: OwnJournalLabels,
  compact = false,
): string {
  if (answer === undefined || answer === "" || (Array.isArray(answer) && answer.length === 0)) return "";
  switch (question.type) {
    case "yes_no": {
      const own = compact ? undefined : question.labels;
      if (answer === "yes") return own?.yes || labels.yes;
      if (answer === "no") return own?.no || labels.no;
      return answer === "na" ? own?.na || labels.na : "";
    }
    case "checkbox":
      return answer === true ? labels.checked : answer === false ? labels.unchecked : "";
    case "number":
    case "scale":
      return typeof answer === "number" ? String(answer).replace(".", ",") : "";
    case "choice":
      return shortText(question.options.find((option) => option.value === answer)?.label ?? "", compact ? 8 : 200);
    case "multi":
      return Array.isArray(answer)
        ? shortText(question.options.filter((option) => answer.includes(option.value)).map((option) => option.label).join(", "), compact ? 8 : 300)
        : "";
    case "datetime": {
      const match = typeof answer === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(answer) : null;
      if (!match) return "";
      return compact ? `${match[4]}:${match[5]}` : `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}`;
    }
    case "text":
      return typeof answer === "string" ? shortText(answer, compact ? 8 : 400) : "";
    case "photo":
      return labels.photos(Array.isArray(answer) ? answer.length : 1);
    case "signature":
      return labels.signed;
    default:
      return "";
  }
}

/** Запись журнала, как её отдаёт API: завершённая проверка со снимком структуры. */
export type OwnJournalRecord = {
  id: string;
  completedAt: string;
  completedByName: string;
  snapshot: unknown;
  answers: unknown;
  evidence: unknown;
  result?: unknown;
  /** Запись исправили после сохранения: когда и кто. */
  editedAt?: string | null;
  editedByName?: string | null;
};
export type OwnJournalCell = { text: string; violation: boolean };
/** Отметка «исправлено»: когда и кем. */
export type OwnJournalEdit = { at: string; by: string };
export type OwnJournalRow = {
  id: string;
  completedAt: string;
  signer: string;
  cells: Record<string, OwnJournalCell>;
  note: string;
  /** null — в записи нечего оценивать. */
  percent: number | null;
  violation: boolean;
  /** null — запись не исправляли. */
  edited: OwnJournalEdit | null;
};

/**
 * Запись → строка листа. Клетки считаются по снимку структуры самой записи:
 * критерий, которого тогда не было, даёт пустую клетку; ответ на удалённый
 * позже критерий на лист не попадает (в записи он остаётся).
 */
export function ownJournalRecordRow(
  columns: readonly OwnJournalColumn[],
  record: OwnJournalRecord,
  labels: OwnJournalLabels,
  compact = false,
): OwnJournalRow {
  const base = {
    id: record.id,
    completedAt: record.completedAt,
    signer: record.completedByName,
    edited: record.editedAt ? { at: record.editedAt, by: record.editedByName ?? "" } : null,
  };
  const definition = checklistDefinitionSchema.safeParse(record.snapshot);
  const answers = checklistAnswersSchema.safeParse(record.answers ?? {});
  if (!definition.success || !answers.success) return { ...base, cells: {}, note: "", percent: null, violation: false };
  const evidence = checklistEvidenceSchema.safeParse(record.evidence ?? {});
  const proof = evidence.success ? evidence.data : {};
  const result = resolveChecklistResult(definition.data, answers.data, record.result);
  const visible = new Map(result.questions.map((question) => [question.questionId, question]));
  const questions = new Map(allChecklistQuestions(definition.data).map((question) => [question.id, question]));
  const cells: Record<string, OwnJournalCell> = {};
  for (const column of columns) {
    const question = questions.get(column.id);
    const outcome = visible.get(column.id);
    if (!question || !outcome) continue;
    cells[column.id] = { text: ownJournalAnswerText(question, answers.data[column.id], labels, compact), violation: outcome.violation };
  }
  const comments: string[] = [];
  let photos = 0;
  for (const question of result.questions) {
    const item = proof[question.questionId];
    if (!item) continue;
    if (item.comment?.trim()) comments.push(item.comment.trim());
    photos += item.photos?.length ?? 0;
  }
  const note = [comments.join("; "), photos > 0 ? labels.photos(photos) : ""].filter(Boolean).join(". ");
  const { earned, possible } = result.score;
  return {
    ...base,
    cells,
    note,
    percent: result.zeroScore ? 0 : possible > 0 ? Math.round((earned / possible) * 100) : null,
    violation: result.violations.length > 0,
  };
}

// ------------------------------------------------------------- месяц в часовом поясе

const partsFormats = new Map<string, Intl.DateTimeFormat>();
function partsFormat(timeZone: string): Intl.DateTimeFormat {
  let format = partsFormats.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    } catch {
      return partsFormat("Europe/Moscow");
    }
    partsFormats.set(timeZone, format);
  }
  return format;
}

export type LocalMoment = { year: number; month: number; day: number; hour: number; minute: number };

/** Момент в часовом поясе организации: запись 31-го в 23:30 остаётся в своём месяце. */
export function localMoment(instant: Date | string, timeZone: string): LocalMoment | null {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(partsFormat(timeZone || "Europe/Moscow").formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute) };
}

const two = (value: number) => String(value).padStart(2, "0");

/** «ДД.ММ ЧЧ:ММ» для столбца «Дата, время». */
export function formatOwnJournalMoment(instant: Date | string, timeZone: string): string {
  const m = localMoment(instant, timeZone);
  return m ? `${two(m.day)}.${two(m.month)} ${two(m.hour)}:${two(m.minute)}` : "";
}

/** Ключ месяца «ГГГГ-ММ». */
export function monthKeyOf(instant: Date | string, timeZone: string): string {
  const m = localMoment(instant, timeZone);
  return m ? `${m.year}-${two(m.month)}` : "";
}

export function parseMonthKey(key: string | null | undefined): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12 ? { year, month } : null;
}

export function shiftMonthKey(key: string, delta: number): string {
  const parsed = parseMonthKey(key);
  if (!parsed) return key;
  const index = parsed.year * 12 + (parsed.month - 1) + delta;
  return `${Math.floor(index / 12)}-${two((index % 12) + 1)}`;
}

export function daysInMonthKey(key: string): number {
  const parsed = parseMonthKey(key);
  return parsed ? new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate() : 31;
}

/**
 * Запрос к БД за месяц: границы в UTC с запасом в сутки с каждой стороны
 * (пояса от −12 до +14 часов); точный отбор — `recordsOfMonth`.
 */
export function monthQueryRange(key: string): { from: Date; to: Date } | null {
  const parsed = parseMonthKey(key);
  if (!parsed) return null;
  const day = 24 * 60 * 60 * 1000;
  return {
    from: new Date(Date.UTC(parsed.year, parsed.month - 1, 1) - day),
    to: new Date(Date.UTC(parsed.year, parsed.month, 1) + day),
  };
}

export function recordsOfMonth<T extends { completedAt: string }>(records: readonly T[], key: string, timeZone: string): T[] {
  return records
    .filter((record) => monthKeyOf(record.completedAt, timeZone) === key)
    .sort((a, b) => a.completedAt.localeCompare(b.completedAt));
}

// ------------------------------------------------------------- лист «По дням»

export function signerInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "");
  return letters.join("") || "—";
}

export type OwnJournalDayGrid = {
  days: number[];
  /** Клетки дня по критерию: `cells[columnId][day]`. */
  cells: Record<string, Record<number, OwnJournalCell>>;
  percent: Record<number, number | null>;
  /** Короткая подпись ответственного в клетке дня. */
  signers: Record<number, string>;
  /** Расшифровка подписей под листом. */
  legend: { mark: string; name: string }[];
  /** Дни, запись которых исправляли. */
  edited: Record<number, OwnJournalEdit>;
};

/**
 * Месяц по дням. Строки — уже посчитанные записи месяца (`ownJournalRecordRow`
 * с короткими знаками); за день берётся последняя запись.
 */
export function ownJournalDayGrid(
  columns: readonly OwnJournalColumn[],
  rows: readonly OwnJournalRow[],
  key: string,
  timeZone: string,
): OwnJournalDayGrid {
  const days = Array.from({ length: daysInMonthKey(key) }, (_, index) => index + 1);
  const byDay = new Map<number, OwnJournalRow>();
  for (const row of [...rows].sort((a, b) => a.completedAt.localeCompare(b.completedAt))) {
    const moment = localMoment(row.completedAt, timeZone);
    if (moment && monthKeyOf(row.completedAt, timeZone) === key) byDay.set(moment.day, row);
  }
  const marks = new Map<string, string>();
  const used = new Set<string>();
  const markOf = (name: string): string => {
    const known = marks.get(name);
    if (known) return known;
    const base = signerInitials(name);
    let mark = base;
    for (let n = 2; used.has(mark); n++) mark = `${base}${n}`;
    used.add(mark);
    marks.set(name, mark);
    return mark;
  };
  const cells: OwnJournalDayGrid["cells"] = Object.fromEntries(columns.map((column) => [column.id, {}]));
  const percent: OwnJournalDayGrid["percent"] = {};
  const signers: OwnJournalDayGrid["signers"] = {};
  const edited: OwnJournalDayGrid["edited"] = {};
  for (const [day, row] of byDay) {
    if (row.edited) edited[day] = row.edited;
    for (const column of columns) {
      const cell = row.cells[column.id];
      if (cell) cells[column.id][day] = cell;
    }
    percent[day] = row.percent;
    signers[day] = markOf(row.signer);
  }
  return { days, cells, percent, signers, legend: [...marks].map(([name, mark]) => ({ mark, name })), edited };
}

// ------------------------------------------------------------- лист месяца целиком

export type OwnJournalMonthSheet = {
  groups: OwnJournalColumnGroup[];
  rows: OwnJournalRow[];
  grid: OwnJournalDayGrid;
  hasScore: boolean;
  hasNotes: boolean;
  /** Сколько записей в месяце. */
  records: number;
};

/**
 * Лист журнала за месяц из его записей — то, что видно на странице журнала;
 * по нему же пишутся файлы и лист для проверяющего. `structure` — текущая
 * структура журнала; `naShort` — «н/п» для листа «По дням» на языке читателя.
 */
export function ownJournalMonthSheet(input: {
  structure: unknown;
  scoring: boolean;
  records: readonly OwnJournalRecord[];
  monthKey: string;
  timeZone: string;
  labels: OwnJournalLabels;
  naShort: string;
}): OwnJournalMonthSheet {
  const parsed = checklistDefinitionSchema.safeParse(input.structure);
  const definition: ChecklistDefinition = parsed.success ? parsed.data : { description: "", sections: [] };
  const groups = ownJournalColumnGroups(definition);
  const columns = groups.flatMap((group) => group.columns);
  const records = recordsOfMonth(input.records, input.monthKey, input.timeZone);
  const compact = records.map((record) => ownJournalRecordRow(columns, record, { ...OWN_JOURNAL_COMPACT_LABELS, na: input.naShort }, true));
  return {
    groups,
    rows: records.map((record) => ownJournalRecordRow(columns, record, input.labels)),
    grid: ownJournalDayGrid(columns, compact, input.monthKey, input.timeZone),
    hasScore: ownJournalShowsScore(input.scoring, definition),
    hasNotes: ownJournalHasNotes(definition),
    records: records.length,
  };
}

// ------------------------------------------------------------- пример для конструктора

/**
 * «Хорошие» ответы по текущей структуре — строка-пример на живом листе
 * конструктора: число внутри нормы, «Да», первый вариант без нарушения.
 * `now` — «ГГГГ-ММ-ДДТЧЧ:ММ» для критерия «Дата и время».
 */
export function sampleJournalAnswers(definition: ChecklistDefinition, now: string): ChecklistAnswers {
  const answers: ChecklistAnswers = {};
  for (const question of allChecklistQuestions(definition)) {
    switch (question.type) {
      case "yes_no":
        answers[question.id] = "yes";
        break;
      case "checkbox":
        answers[question.id] = true;
        break;
      case "scale":
        answers[question.id] = question.max;
        break;
      case "number": {
        const v = question.violation;
        const lower = typeof v?.value === "number" ? v.value : null;
        const upper = typeof v?.upper === "number" ? v.upper : null;
        const value =
          v?.operator === "not_between" && lower !== null && upper !== null
            ? Math.round(((lower + upper) / 2) * 10) / 10
            : (v?.operator === "lt" || v?.operator === "gt") && lower !== null
              ? lower
              : Math.max(question.min, Math.min(question.max, 1));
        answers[question.id] = value;
        break;
      }
      case "choice": {
        const option = question.options.find((entry) => !entry.violation) ?? question.options[0];
        if (option) answers[question.id] = option.value;
        break;
      }
      case "multi": {
        const option = question.options.find((entry) => !entry.violation) ?? question.options[0];
        if (option) answers[question.id] = [option.value];
        break;
      }
      case "datetime":
        answers[question.id] = now;
        break;
      default:
        break;
    }
  }
  return answers;
}
