import assert from "node:assert/strict";
import test from "node:test";
import { buildTimeline, phrases, phrasesFromText, revealTimes } from "./timeline";
import { ICON_KEYS } from "./icons";

test("без голоса — по 5 с", () => {
  assert.deepEqual(buildTimeline([null, null]), [
    { from: 0, duration: 162 },
    { from: 162, duration: 150 },
  ]);
});

test("с голосом — длительность озвучки + 0.6 с", () => {
  const v = { audioSrc: "a.mp3", durationSec: 4, words: [] };
  assert.equal(buildTimeline([v])[0].duration, Math.ceil(4.6 * 30) + 12);
});

test("фразы: режутся по точке/запятой и не длиннее 6 слов", () => {
  const w = "журналы заполняются сами, а вы только проверяете результат каждый день".split(" ").map((t, i) => ({ text: t, start: i, end: i + 0.9 }));
  const p = phrases(w);
  assert.equal(p[0].text, "журналы заполняются сами,");
  assert.ok(p.every((x) => x.text.split(" ").length <= 6));
  assert.equal(p.at(-1)!.end, w.at(-1)!.end);
  assert.equal(p.map((x) => x.text).join(" "), w.map((x) => x.text).join(" "));
});

test("фразы без голоса: равномерно по длительности", () => {
  const p = phrasesFromText("раз два три четыре пять шесть семь восемь", 8);
  assert.ok(p.every((x) => x.text.split(" ").length <= 6));
  assert.equal(p[0].start, 0);
  assert.equal(p.at(-1)!.end, 8);
  assert.deepEqual(phrasesFromText("   ", 5), []);
});

test("появление элементов — в первые 70 %", () => {
  const t = revealTimes(4, 10);
  assert.equal(t.length, 4);
  assert.ok(t[0] >= 0.3);
  assert.ok(t[3] <= 7);
  assert.deepEqual(revealTimes(0, 10), []);
  assert.equal(revealTimes(1, 10).length, 1);
});

test("иконки: уникальные ключи предметной области", () => {
  assert.equal(new Set(ICON_KEYS).size, ICON_KEYS.length);
  assert.ok(ICON_KEYS.length >= 28 && ICON_KEYS.includes("journal") && ICON_KEYS.includes("rocket"));
});

test("строки фразы: 36 знаков — две, короткая — одна, длинная — три", async () => {
  const { phraseLines } = await import("./phrase-lines");
  assert.equal(phraseLines("Смена за сменой журналы заполняются,"), 2);
  assert.equal(phraseLines("есть способ проще."), 1);
  assert.equal(phraseLines("а ".repeat(1) + "слово ".repeat(40).trim()), 3);
});
