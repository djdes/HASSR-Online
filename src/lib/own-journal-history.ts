/**
 * History of the journal constructor (Ctrl+Z / Ctrl+Shift+Z). Pure: the component keeps one
 * `History` value and replaces it.
 *
 * A step is one change of the state. Typing is many changes of one field, so consecutive changes
 * of the same field made without a pause are one step: the field is found by comparing the two
 * states (`historyTag`), the component does not have to name it.
 */
export type History<T> = {
  past: T[];
  present: T;
  future: T[];
  /** The field changed by the last step, when it was a text or a number; null — a step that never merges. */
  tag: string | null;
  /** When the last step was made or extended, ms. */
  at: number;
};

export const HISTORY_LIMIT = 100;
/** A pause longer than this ends the step: what is typed next is a new one. */
export const HISTORY_MERGE_MS = 1000;
/** A rename touches the section and its hidden category: a few fields may change together. */
const TAG_FIELDS_MAX = 4;
/** A changed identifier or type is a structural change even when it is a single string. */
const STRUCTURAL_KEYS = new Set(["id", "type", "value", "questionId", "operator"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Paths of the changed text and number fields; false — the shape changed, the step stands alone. */
function collect(before: unknown, after: unknown, path: string, key: string, out: string[]): boolean {
  if (before === after) return true;
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) return false;
    return before.every((item, index) => collect(item, after[index], `${path}.${index}`, key, out));
  }
  if (isRecord(before) && isRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const name of keys) {
      const a = before[name];
      const b = after[name];
      if ((a === undefined) !== (b === undefined)) return false;
      if (!collect(a, b, `${path}.${name}`, name, out)) return false;
    }
    return true;
  }
  const text = typeof before === "string" && typeof after === "string";
  const number = typeof before === "number" && typeof after === "number";
  if ((!text && !number) || STRUCTURAL_KEYS.has(key)) return false;
  out.push(path);
  return out.length <= TAG_FIELDS_MAX;
}

/** The field (or the few fields) a change touched, or null when the change is not typing. */
export function historyTag(before: unknown, after: unknown): string | null {
  const out: string[] = [];
  if (!collect(before, after, "", "", out) || out.length === 0) return null;
  return out.join("|");
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function historyStart<T>(present: T): History<T> {
  return { past: [], present, future: [], tag: null, at: 0 };
}

/** A new state. Typing in the same field without a pause extends the last step. */
export function historyPush<T>(history: History<T>, next: T, now: number): History<T> {
  if (same(history.present, next)) return history;
  const tag = historyTag(history.present, next);
  const merges = tag !== null && tag === history.tag && history.past.length > 0 && now - history.at <= HISTORY_MERGE_MS;
  if (merges) return { ...history, present: next, future: [], at: now };
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [], tag, at: now };
}

export function historyUndo<T>(history: History<T>): History<T> {
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], tag: null, at: 0 };
}

export function historyRedo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: history.future.slice(1), tag: null, at: 0 };
}
