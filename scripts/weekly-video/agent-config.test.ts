import assert from "node:assert/strict";
import test from "node:test";

import { parseAgentConfig } from "./agent-config";
import { chunkRanges } from "./upload";
import { wordsFromAlignment } from "./voice";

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
