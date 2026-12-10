import { JOURNAL_FAQ_UNIQUE_A } from "./ru-a";
import { JOURNAL_FAQ_UNIQUE_B } from "./ru-b";
import type { JournalFaqUnique } from "./types";

export type { JournalFaqUnique } from "./types";

const ALL: Readonly<Record<string, JournalFaqUnique>> = { ...JOURNAL_FAQ_UNIQUE_A, ...JOURNAL_FAQ_UNIQUE_B };

/** Уникальные ответы FAQ журнала — только для русской версии. */
export function journalFaqUnique(code: string): JournalFaqUnique | null {
  return Object.hasOwn(ALL, code) ? ALL[code] : null;
}

export const JOURNAL_FAQ_UNIQUE_CODES: ReadonlyArray<string> = Object.keys(ALL);
