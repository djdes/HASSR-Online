/**
 * Несохранённый текст в редакторах пунктов ППК (spec `ppk-improvements-2026-12-05`):
 * редактор отмечает себя, окно и страница пункта спрашивают перед уходом.
 * Без браузера — для клиента и тестов; хук — `unsaved-guard.ts`.
 */
const dirty = new Set<symbol>();

/** Редактор `token` с несохранёнными изменениями (`true`) или без них. */
export function setPpkUnsaved(token: symbol, value: boolean): void {
  if (value) dirty.add(token);
  else dirty.delete(token);
}

/** Есть ли несохранённое хоть в одном редакторе. */
export function hasPpkUnsaved(): boolean {
  return dirty.size > 0;
}

let leaveAllowed = false;

/**
 * Человек уже ответил «Не сохранять» и страница уходит полной загрузкой —
 * браузер второй раз не спрашивает (`beforeunload`). `false` — снова спрашивать.
 */
export function allowPpkLeave(value = true): void {
  leaveAllowed = value;
}

/** Уход со страницы уже подтверждён. */
export function ppkLeaveAllowed(): boolean {
  return leaveAllowed;
}

/** Клавиши «Сохранить»: Ctrl+S или ⌘S — по физической клавише, чтобы работало и в русской раскладке. */
export function isPpkSaveShortcut(event: {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return event.code === "KeyS" || event.key.toLowerCase() === "s";
}
