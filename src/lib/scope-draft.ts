/**
 * Text typed into the «new item» field of a step list (cleaning checklist of a
 * room, `ScopeListEditor`). The field is separate from the list: before
 * 2026-12-09 its text joined the list only on Enter or «+», and «Сохранить»
 * of the room window silently dropped it — the client's fifth checklist item
 * «did not save». Now the field commits on leaving it; a repeated item is
 * reported instead of disappearing.
 */
export type ScopeDraftOutcome =
  | { kind: "empty" }
  | { kind: "duplicate" }
  | { kind: "add"; text: string };

export function scopeDraftOutcome(existing: readonly string[], draft: string): ScopeDraftOutcome {
  const text = draft.trim();
  if (!text) return { kind: "empty" };
  const key = text.toLowerCase();
  if (existing.some((item) => item.trim().toLowerCase() === key)) return { kind: "duplicate" };
  return { kind: "add", text };
}
