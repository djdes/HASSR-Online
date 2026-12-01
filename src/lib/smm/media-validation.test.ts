import assert from "node:assert/strict";
import test from "node:test";

import { mediaItemSchema, pollSchema } from "./media";

const pathFor = (extension: string) => `smm-media/abcdefghijklmnop.${extension}`;

test("stored media cannot be relabelled to use another publication adapter", () => {
  for (const [extension, kind] of [
    ["jpg", "image"], ["png", "image"], ["webp", "image"], ["gif", "image"],
    ["mp4", "video"], ["mp3", "audio"],
  ] as const) {
    assert.equal(mediaItemSchema.safeParse({ path: pathFor(extension), kind }).success, true);
    for (const otherKind of ["image", "video", "audio"] as const) {
      if (otherKind !== kind) {
        assert.equal(mediaItemSchema.safeParse({ path: pathFor(extension), kind: otherKind }).success, false);
      }
    }
  }
});

test("media selection rejects paths outside the protected media directory", () => {
  for (const path of ["../abcdefghijklmnop.mp4", "smm-media/../abcdefghijklmnop.mp4", "https://example.com/abcdefghijklmnop.mp4"]) {
    assert.equal(mediaItemSchema.safeParse({ path, kind: "video" }).success, false);
  }
});

test("a quiz requires an existing single correct option", () => {
  const poll = { question: "Выберите верный ответ", options: ["Первый", "Второй"], quiz: true };
  assert.equal(pollSchema.safeParse({ ...poll, correctOption: 1 }).success, true);
  for (const invalid of [{}, { correctOption: -1 }, { correctOption: 2 }, { correctOption: 0.5 }, { correctOption: 0, multiple: true }]) {
    assert.equal(pollSchema.safeParse({ ...poll, ...invalid }).success, false);
  }
});
