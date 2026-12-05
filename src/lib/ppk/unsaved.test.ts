import { test } from "node:test";
import assert from "node:assert/strict";
import { allowPpkLeave, hasPpkUnsaved, isPpkSaveShortcut, ppkLeaveAllowed, setPpkUnsaved } from "./unsaved";

test("setPpkUnsaved/hasPpkUnsaved: несохранённое есть, пока хоть один редактор не сохранён", () => {
  const a = Symbol("a");
  const b = Symbol("b");
  assert.equal(hasPpkUnsaved(), false);
  setPpkUnsaved(a, true);
  setPpkUnsaved(b, true);
  assert.equal(hasPpkUnsaved(), true);
  setPpkUnsaved(a, false);
  assert.equal(hasPpkUnsaved(), true);
  setPpkUnsaved(b, false);
  assert.equal(hasPpkUnsaved(), false);
});

test("setPpkUnsaved: повтор и снятие несуществующего не ломают счёт", () => {
  const a = Symbol("a");
  setPpkUnsaved(a, true);
  setPpkUnsaved(a, true);
  setPpkUnsaved(a, false);
  assert.equal(hasPpkUnsaved(), false);
  setPpkUnsaved(Symbol("never"), false);
  assert.equal(hasPpkUnsaved(), false);
});

test("allowPpkLeave: после «Не сохранять» браузер второй раз не спрашивает; сброс — снова спрашивает", () => {
  assert.equal(ppkLeaveAllowed(), false);
  allowPpkLeave();
  assert.equal(ppkLeaveAllowed(), true);
  allowPpkLeave(false);
  assert.equal(ppkLeaveAllowed(), false);
});

test("isPpkSaveShortcut: Ctrl+S и ⌘S, в том числе в русской раскладке", () => {
  const key = (patch: Partial<Parameters<typeof isPpkSaveShortcut>[0]>) => ({
    key: "s",
    code: "KeyS",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...patch,
  });
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true })), true);
  assert.equal(isPpkSaveShortcut(key({ metaKey: true })), true);
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true, key: "ы" })), true);
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true, key: "S", code: "KeyS" })), true);
  assert.equal(isPpkSaveShortcut(key({})), false);
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isPpkSaveShortcut(key({ ctrlKey: true, key: "d", code: "KeyD" })), false);
});
