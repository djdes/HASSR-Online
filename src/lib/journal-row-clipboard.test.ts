import assert from "node:assert/strict";
import test from "node:test";

import {
  ROW_CLIPBOARD_MAX_ROWS,
  buildRowClipboard,
  clearRowClipboard,
  parseRowClipboard,
  pickRowsInTableOrder,
  readRowClipboard,
  resolveRowClipboardShortcut,
  rowClipboardKey,
  writeRowClipboard,
} from "@/lib/journal-row-clipboard";

type Row = { id: string; name: string };

function parseRow(value: unknown): Row | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") return null;
  return { id: record.id, name: record.name };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const NOW = new Date("2026-12-16T09:30:00.000Z");

test("round-trip: записанные строки читаются тем же журналом", () => {
  const storage = memoryStorage();
  const clip = buildRowClipboard({
    journalCode: "traceability_test",
    rows: [{ id: "a", name: "Сахар" }, { id: "b", name: "Клубника" }],
    now: NOW,
    sourceDocumentId: "doc-1",
  });
  assert.equal(writeRowClipboard(storage, clip), true);
  const read = readRowClipboard(storage, "traceability_test", parseRow);
  assert.deepEqual(read?.rows, [{ id: "a", name: "Сахар" }, { id: "b", name: "Клубника" }]);
  assert.equal(read?.copiedAt, NOW.toISOString());
  assert.equal(read?.sourceDocumentId, "doc-1");
});

test("строки другого журнала не вставляются", () => {
  const storage = memoryStorage();
  writeRowClipboard(storage, buildRowClipboard({ journalCode: "incoming_control", rows: [{ id: "a", name: "x" }], now: NOW }));
  assert.equal(readRowClipboard(storage, "traceability_test", parseRow), null);
  // Даже если кто-то подложил чужой буфер под наш ключ.
  storage.setItem(rowClipboardKey("traceability_test"), storage.getItem(rowClipboardKey("incoming_control"))!);
  assert.equal(readRowClipboard(storage, "traceability_test", parseRow), null);
});

test("мусор, другая версия и пустой список — null", () => {
  assert.equal(parseRowClipboard(null, "j", parseRow), null);
  assert.equal(parseRowClipboard("{not json", "j", parseRow), null);
  assert.equal(parseRowClipboard("[]", "j", parseRow), null);
  assert.equal(parseRowClipboard(JSON.stringify({ version: 2, journalCode: "j", rows: [{ id: "a", name: "x" }] }), "j", parseRow), null);
  assert.equal(parseRowClipboard(JSON.stringify({ version: 1, journalCode: "j", rows: [] }), "j", parseRow), null);
  assert.equal(parseRowClipboard(JSON.stringify({ version: 1, journalCode: "j", rows: "x" }), "j", parseRow), null);
});

test("негодные строки отбрасываются, падение нормализатора не ломает чтение", () => {
  const raw = JSON.stringify({
    version: 1,
    journalCode: "j",
    rows: [{ id: "a", name: "ok" }, { id: 1 }, null, { id: "boom", name: "boom" }],
  });
  const parsed = parseRowClipboard(raw, "j", (value) => {
    const row = parseRow(value);
    if (row?.id === "boom") throw new Error("broken row");
    return row;
  });
  assert.deepEqual(parsed?.rows, [{ id: "a", name: "ok" }]);
});

test("не больше лимита строк", () => {
  const rows = Array.from({ length: ROW_CLIPBOARD_MAX_ROWS + 5 }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
  const clip = buildRowClipboard({ journalCode: "j", rows, now: NOW });
  assert.equal(clip.rows.length, ROW_CLIPBOARD_MAX_ROWS);
  const raw = JSON.stringify({ ...clip, rows });
  assert.equal(parseRowClipboard(raw, "j", parseRow)?.rows.length, ROW_CLIPBOARD_MAX_ROWS);
});

test("переполненное хранилище: запись возвращает false, а не бросает", () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => undefined,
  };
  assert.equal(writeRowClipboard(storage, buildRowClipboard({ journalCode: "j", rows: [{ id: "a", name: "x" }], now: NOW })), false);
});

test("забыть скопированное", () => {
  const storage = memoryStorage();
  writeRowClipboard(storage, buildRowClipboard({ journalCode: "j", rows: [{ id: "a", name: "x" }], now: NOW }));
  clearRowClipboard(storage, "j");
  assert.equal(readRowClipboard(storage, "j", parseRow), null);
});

test("копируются строки в порядке таблицы, а не в порядке галочек", () => {
  const rows = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }];
  assert.deepEqual(pickRowsInTableOrder(rows, ["4", "1", "3"]).map((row) => row.id), ["1", "3", "4"]);
  assert.deepEqual(pickRowsInTableOrder(rows, ["missing"]), []);
});

const base = {
  code: "KeyC",
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  inEditable: false,
  hasTextSelection: false,
  dialogOpen: false,
  canCopy: true,
  canPaste: true,
};

test("Ctrl+C / ⌘C копирует, Ctrl+V / ⌘V вставляет — и в русской раскладке", () => {
  assert.equal(resolveRowClipboardShortcut(base), "copy");
  assert.equal(resolveRowClipboardShortcut({ ...base, ctrlKey: false, metaKey: true }), "copy");
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyV" }), "paste");
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyV", ctrlKey: false, metaKey: true }), "paste");
});

test("горячие клавиши не мешают обычному копированию текста", () => {
  assert.equal(resolveRowClipboardShortcut({ ...base, inEditable: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyV", inEditable: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, hasTextSelection: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, dialogOpen: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyV", dialogOpen: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, ctrlKey: false }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, shiftKey: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, altKey: true }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyX" }), null);
});

test("нечего копировать или вставлять — клавиша остаётся браузеру", () => {
  assert.equal(resolveRowClipboardShortcut({ ...base, canCopy: false }), null);
  assert.equal(resolveRowClipboardShortcut({ ...base, code: "KeyV", canPaste: false }), null);
});
