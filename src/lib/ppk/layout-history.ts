/**
 * «Отменить» в режиме правки структуры ППК (spec `ppk-improvements-2026-12-05`):
 * история прежних структур. Отменяются названия, удаление из программы и
 * возврат, порядок и перенос; изменение набора своих пунктов (добавление,
 * «Удалить навсегда») не отменяется — оно трогает данные пунктов.
 */
import { customLayoutItems, type PpkLayout } from "./structure-layout";

/** Шагов отмены не больше — старые забываются. */
export const PPK_UNDO_LIMIT = 50;

/** Новая история с ещё одним шагом в конце. */
export function pushUndo<T>(history: readonly T[], previous: T, limit = PPK_UNDO_LIMIT): T[] {
  const next = [...history, previous];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** Последний шаг и история без него; отменять нечего — `previous: null`. */
export function popUndo<T>(history: readonly T[]): { history: T[]; previous: T | null } {
  if (history.length === 0) return { history: [], previous: null };
  return { history: history.slice(0, -1), previous: history[history.length - 1] };
}

const customIds = (layout: PpkLayout) =>
  customLayoutItems(layout)
    .map((item) => item.id)
    .sort()
    .join(" ");

/** Правку можно отменить: структура изменилась, а набор своих пунктов — нет. */
export function undoableChange(previous: PpkLayout, next: PpkLayout): boolean {
  return previous !== next && customIds(previous) === customIds(next);
}

/** Клавиши «Отменить»: Ctrl+Z или ⌘Z — по физической клавише (русская раскладка), без Shift («повторить») и Alt. */
export function isPpkUndoShortcut(event: {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return event.code === "KeyZ" || event.key.toLowerCase() === "z";
}
