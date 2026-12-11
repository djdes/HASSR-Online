import assert from "node:assert/strict";
import test from "node:test";

import { youtubeDescription, youtubeSnippet } from "./youtube-metadata";

const WEEK = "2026-12-14";

test("youtubeDescription: убирает < и >, добавляет ссылку", () => {
  const d = youtubeDescription("Текст <b>жирный</b>", WEEK);
  assert.ok(!/[<>]/.test(d));
  assert.match(d, /utm_campaign=weekly-2026-12-14/);
});

test("youtubeDescription: ≤ 4900 байт, ссылка цела, режется текст", () => {
  const long = "Я".repeat(4000); // 8000 байт
  const withLink = `${long}\n\nhttps://wesetup.ru/?utm_source=video&utm_medium=youtube&utm_campaign=weekly-${WEEK}`;
  for (const input of [long, withLink]) {
    const d = youtubeDescription(input, WEEK);
    assert.ok(Buffer.byteLength(d, "utf8") <= 4900, String(Buffer.byteLength(d, "utf8")));
    assert.ok(d.endsWith(`utm_campaign=weekly-${WEEK}`), "ссылка в конце, не обрезана");
    assert.ok(!d.includes("\uFFFD"));
  }
});

test("youtubeDescription: короткое не трогаем", () => {
  const short = "Коротко https://wesetup.ru/x";
  assert.equal(youtubeDescription(short, WEEK), short);
});

test("youtubeSnippet: название и теги без скобок", () => {
  const s = youtubeSnippet({ title: "A <b> title", description: "d", tags: ["<x>", " y ", "<>"], weekKey: WEEK });
  assert.equal(s.title, "A b title");
  assert.deepEqual(s.tags, ["x", "y"]);
});
