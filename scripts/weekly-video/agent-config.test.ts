import assert from "node:assert/strict";
import test from "node:test";

import { parseAgentConfig } from "./agent-config";
import { staleLocalFiles } from "./cleanup";
import { CHUNK_BYTES, chunkRanges, resumeDecision } from "./upload";
import { redact, synthSlides, wordsFromAlignment } from "./voice";

const valid = { siteUrl: "https://wesetup.ru", token: "a".repeat(64), pollSeconds: 60, envFile: "D:/www/Wesetup.ru/.env", workDir: "C:/wv" };

test("parseAgentConfig accepts a valid config", () => {
  assert.equal(parseAgentConfig(valid).siteUrl, "https://wesetup.ru");
  assert.equal(parseAgentConfig({ ...valid, siteUrl: "http://localhost:3000/" }).siteUrl, "http://localhost:3000");
});

test("parseAgentConfig rejects foreign hosts and empty token", () => {
  assert.throws(() => parseAgentConfig({ ...valid, siteUrl: "https://evil.example" }));
  assert.throws(() => parseAgentConfig({ ...valid, siteUrl: "https://wesetup.ru.evil.example" }));
  assert.throws(() => parseAgentConfig({ ...valid, siteUrl: "http://localhost.evil.example" }));
  assert.throws(() => parseAgentConfig({ ...valid, siteUrl: "http://wesetup.ru" }));
  assert.throws(() => parseAgentConfig({ ...valid, token: "" }));
});

test("chunkRanges splits into <= 4 MB parts", () => {
  const MB = 1024 * 1024;
  assert.deepEqual(chunkRanges(0), []);
  assert.deepEqual(chunkRanges(10), [{ offset: 0, length: 10 }]);
  assert.deepEqual(chunkRanges(9 * MB), [
    { offset: 0, length: 4 * MB },
    { offset: 4 * MB, length: 4 * MB },
    { offset: 8 * MB, length: MB },
  ]);
});

test("wordsFromAlignment groups characters into words", () => {
  const characters = [..."Да нет"];
  const starts = characters.map((_, i) => i * 0.1);
  const ends = characters.map((_, i) => i * 0.1 + 0.1);
  const words = wordsFromAlignment({ characters, character_start_times_seconds: starts, character_end_times_seconds: ends });
  assert.deepEqual(words.map((w) => w.text), ["Да", "нет"]);
  assert.equal(words[1].start, 0.3);
});

test("resumeDecision: lost response, server already has the chunk", () => {
  const total = 10 * CHUNK_BYTES;
  assert.deepEqual(resumeDecision(2 * CHUNK_BYTES, CHUNK_BYTES, CHUNK_BYTES, total), { action: "continue", offset: 2 * CHUNK_BYTES });
});

test("resumeDecision: other chunk boundary continues from there, junk restarts", () => {
  const total = 10 * CHUNK_BYTES;
  assert.deepEqual(resumeDecision(CHUNK_BYTES, 3 * CHUNK_BYTES, CHUNK_BYTES, total), { action: "continue", offset: CHUNK_BYTES });
  assert.deepEqual(resumeDecision(0, CHUNK_BYTES, CHUNK_BYTES, total), { action: "continue", offset: 0 });
  assert.deepEqual(resumeDecision(CHUNK_BYTES + 5, CHUNK_BYTES, CHUNK_BYTES, total), { action: "restart" });
  assert.deepEqual(resumeDecision(undefined, 0, 10, total), { action: "restart" });
  assert.deepEqual(resumeDecision(total + 1, 0, 10, total), { action: "restart" });
  assert.deepEqual(resumeDecision(7, 0, 7, 7), { action: "continue", offset: 7 });
});

test("redact strips IPs and via-hosts from curl errors", () => {
  const out = redact("curl: (28) Failed to connect to api.elevenlabs.io port 443 via 78.17.159.32 after 21067 ms");
  assert.ok(!out.includes("78.17.159.32"));
  assert.ok(!out.includes(" via "));
  assert.equal(redact("host 1.2.3.4 down"), "host x.x.x.x down");
});

test("synthSlides stops when shouldStop turns true and returns silence", async () => {
  const slides = [{ say: "один два три четыре пять шесть семь" }, { say: "восемь девять десять одиннадцать" }] as never;
  let calls = 0;
  const voices = await synthSlides(slides, {
    workDir: "C:/tmp/wv-task5/test-stop",
    request: async () => {
      calls += 1;
      throw new Error("must not be called");
    },
    shouldStop: () => true,
  });
  assert.equal(calls, 0);
  assert.deepEqual(voices, [null, null]);
});

test("staleLocalFiles: старше 14 дней, только mp4/jpg, текущий выпуск не трогаем", () => {
  const DAY = 86_400_000;
  const now = 100 * DAY;
  const files = [
    { name: "old.mp4", mtimeMs: now - 15 * DAY },
    { name: "old.jpg", mtimeMs: now - 15 * DAY },
    { name: "fresh.mp4", mtimeMs: now - 13 * DAY },
    { name: "cur.mp4", mtimeMs: now - 30 * DAY },
    { name: "notes.txt", mtimeMs: now - 30 * DAY },
  ];
  assert.deepEqual(staleLocalFiles(files, now, "cur"), ["old.mp4", "old.jpg"]);
  assert.deepEqual(staleLocalFiles(files, now, null), ["old.mp4", "old.jpg", "cur.mp4"]);
});
