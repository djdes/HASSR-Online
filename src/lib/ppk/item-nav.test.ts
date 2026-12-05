import { test } from "node:test";
import assert from "node:assert/strict";
import type { PpkStatus } from "./status";
import { ppkItemNeighbours, ppkNextUnfilledAfter } from "./item-nav";

const items = ["1-1", "1-2", "2-1", "c-aaaaaaaaaaaa", "app-1"].map((id) => ({ id }));
const statuses = (map: Record<string, PpkStatus>) => map;

test("ppkItemNeighbours: соседи и позиция по порядку программы", () => {
  assert.deepEqual(ppkItemNeighbours(items, "2-1"), { index: 3, total: 5, prev: { id: "1-2" }, next: { id: "c-aaaaaaaaaaaa" } });
});

test("ppkItemNeighbours: у первого нет предыдущего, у последнего — следующего", () => {
  assert.deepEqual(ppkItemNeighbours(items, "1-1"), { index: 1, total: 5, prev: null, next: { id: "1-2" } });
  assert.deepEqual(ppkItemNeighbours(items, "app-1"), { index: 5, total: 5, prev: { id: "c-aaaaaaaaaaaa" }, next: null });
});

test("ppkItemNeighbours: пункта нет в программе (удалён или неизвестен) — листания нет", () => {
  assert.equal(ppkItemNeighbours(items, "3-1"), null);
  assert.equal(ppkItemNeighbours([], "1-1"), null);
});

test("ppkNextUnfilledAfter: первый незаполненный после текущего", () => {
  const map = statuses({ "1-1": "done", "1-2": "empty", "2-1": "done", "c-aaaaaaaaaaaa": "started", "app-1": "empty" });
  assert.deepEqual(ppkNextUnfilledAfter(items, map, "1-2"), { id: "c-aaaaaaaaaaaa" });
  assert.deepEqual(ppkNextUnfilledAfter(items, map, "1-1"), { id: "1-2" });
});

test("ppkNextUnfilledAfter: по кругу — после последнего ищет с начала, текущий не считается", () => {
  const map = statuses({ "1-1": "done", "1-2": "empty", "2-1": "done", "c-aaaaaaaaaaaa": "done", "app-1": "empty" });
  assert.deepEqual(ppkNextUnfilledAfter(items, map, "app-1"), { id: "1-2" });
  // Незаполнен только текущий — дальше идти некуда.
  const onlyCurrent = statuses({ "1-1": "done", "1-2": "empty", "2-1": "done", "c-aaaaaaaaaaaa": "done", "app-1": "done" });
  assert.equal(ppkNextUnfilledAfter(items, onlyCurrent, "1-2"), null);
});

test("ppkNextUnfilledAfter: всё заполнено — null; статуса нет — пункт незаполнен", () => {
  const all = statuses({ "1-1": "done", "1-2": "done", "2-1": "done", "c-aaaaaaaaaaaa": "done", "app-1": "done" });
  assert.equal(ppkNextUnfilledAfter(items, all, "2-1"), null);
  assert.deepEqual(ppkNextUnfilledAfter(items, statuses({ "1-1": "done" }), "1-1"), { id: "1-2" });
});

test("ppkNextUnfilledAfter: текущий пункт вне программы — первый незаполненный с начала", () => {
  const map = statuses({ "1-1": "done", "1-2": "done", "2-1": "empty", "c-aaaaaaaaaaaa": "empty", "app-1": "empty" });
  assert.deepEqual(ppkNextUnfilledAfter(items, map, "3-1"), { id: "2-1" });
});
