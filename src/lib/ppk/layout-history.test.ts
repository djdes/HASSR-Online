import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addLayoutCustomItem,
  defaultPpkLayout,
  setLayoutItemHidden,
  setLayoutItemTitle,
  shiftLayoutItem,
} from "./structure-layout";
import { PPK_UNDO_LIMIT, isPpkUndoShortcut, popUndo, pushUndo, undoableChange } from "./layout-history";

const base = defaultPpkLayout();

test("pushUndo/popUndo: шаги отменяются в обратном порядке", () => {
  const renamed = setLayoutItemTitle(base, "1-2", "Схема управления");
  const moved = shiftLayoutItem(renamed, "1-2", 1);
  let history = pushUndo([], base);
  history = pushUndo(history, renamed);
  const first = popUndo(history);
  assert.equal(first.previous, renamed);
  const second = popUndo(first.history);
  assert.equal(second.previous, base);
  assert.deepEqual(popUndo(second.history), { history: [], previous: null });
  assert.notEqual(moved, renamed);
});

test("pushUndo: история не растёт сверх предела — забываются самые старые шаги", () => {
  let history: ReturnType<typeof pushUndo<number>> = [];
  for (let step = 0; step < PPK_UNDO_LIMIT + 7; step += 1) history = pushUndo(history, step);
  assert.equal(history.length, PPK_UNDO_LIMIT);
  assert.equal(history[0], 7);
  assert.equal(history.at(-1), PPK_UNDO_LIMIT + 6);
});

test("pushUndo/popUndo: исходный массив не меняется", () => {
  const history = pushUndo([], base);
  pushUndo(history, base);
  popUndo(history);
  assert.equal(history.length, 1);
});

test("undoableChange: переименование, удаление из программы и перенос — отменяемы", () => {
  assert.equal(undoableChange(base, setLayoutItemTitle(base, "1-2", "Своё название")), true);
  assert.equal(undoableChange(base, setLayoutItemHidden(base, "1-2", true)), true);
  assert.equal(undoableChange(base, shiftLayoutItem(base, "1-2", 1)), true);
});

test("undoableChange: та же структура — отменять нечего", () => {
  assert.equal(undoableChange(base, base), false);
});

test("undoableChange: изменился набор своих пунктов (добавлен или удалён навсегда) — не отменяется", () => {
  const added = addLayoutCustomItem(base, "primary", "c-aaaaaaaaaaaa", "Свой пункт");
  assert.equal(undoableChange(base, added), false);
  assert.equal(undoableChange(added, base), false);
  // Свой пункт переименован или перенесён — набор тот же, отменить можно.
  assert.equal(undoableChange(added, setLayoutItemTitle(added, "c-aaaaaaaaaaaa", "Другое название")), true);
  assert.equal(undoableChange(added, setLayoutItemHidden(added, "c-aaaaaaaaaaaa", true)), true);
});

test("isPpkUndoShortcut: Ctrl+Z и ⌘Z (и в русской раскладке), без Shift и Alt", () => {
  const key = (patch: Partial<Parameters<typeof isPpkUndoShortcut>[0]>) => ({
    key: "z",
    code: "KeyZ",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...patch,
  });
  assert.equal(isPpkUndoShortcut(key({ ctrlKey: true })), true);
  assert.equal(isPpkUndoShortcut(key({ metaKey: true })), true);
  assert.equal(isPpkUndoShortcut(key({ ctrlKey: true, key: "я" })), true);
  assert.equal(isPpkUndoShortcut(key({})), false);
  // Ctrl+Shift+Z — «повторить», не «отменить».
  assert.equal(isPpkUndoShortcut(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isPpkUndoShortcut(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isPpkUndoShortcut(key({ ctrlKey: true, key: "y", code: "KeyY" })), false);
});
