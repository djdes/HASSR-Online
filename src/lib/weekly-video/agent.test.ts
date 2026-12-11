import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { acceptChunk, isClaimable } from "./chunks";
import { seal, unseal } from "./crypto.server";
import { privateMediaDir, privateMediaPath } from "../smm/media-storage.server";

test("chunk: 0 — заново, продолжение — дописать, разрыв — отказ", () => {
  assert.equal(acceptChunk(0, 0, 100, 1000), "restart");
  assert.equal(acceptChunk(5_000_000, 0, 100, 9_000_000), "restart");
  assert.equal(acceptChunk(100, 100, 100, 1000), "append");
  assert.equal(acceptChunk(100, 300, 100, 1000), "reject");
  assert.equal(acceptChunk(0, 0, 4 * 1024 * 1024 + 1, 9e6), "reject");
  assert.equal(acceptChunk(900, 900, 200, 1000), "reject"); // за пределы total
});

test("seal/unseal туда-обратно и отказ без ключа", () => {
  const old = process.env.VIDEO_ENCRYPTION_KEY;
  try {
    process.env.VIDEO_ENCRYPTION_KEY = "x".repeat(32);
    const sealed = seal({ a: 1, b: "т" });
    assert.notEqual(sealed, JSON.stringify({ a: 1, b: "т" }));
    assert.deepEqual(unseal<{ a: number; b: string }>(sealed), { a: 1, b: "т" });
    assert.notEqual(seal("q"), seal("q"));
    process.env.VIDEO_ENCRYPTION_KEY = "y".repeat(32);
    assert.throws(() => unseal(sealed));
    delete process.env.VIDEO_ENCRYPTION_KEY;
    assert.throws(() => seal(1), /Не задан VIDEO_ENCRYPTION_KEY/);
    assert.throws(() => unseal(sealed), /Не задан VIDEO_ENCRYPTION_KEY/);
  } finally {
    if (old === undefined) delete process.env.VIDEO_ENCRYPTION_KEY;
    else process.env.VIDEO_ENCRYPTION_KEY = old;
  }
});

test("claim после истечения аренды", () => {
  assert.equal(isClaimable({ status: "rendering", leaseUntil: new Date(0) }, new Date()), true);
  assert.equal(isClaimable({ status: "rendering", leaseUntil: new Date(Date.now() + 60_000) }, new Date()), false);
  assert.equal(isClaimable({ status: "render", leaseUntil: null }, new Date()), true);
  assert.equal(isClaimable({ status: "review", leaseUntil: null }, new Date()), false);
});

test("weekly-video пути медиа: файл и .part, без выхода из каталога", () => {
  assert.equal(privateMediaPath("weekly-video/abc123.mp4"), join(privateMediaDir(), "weekly-video", "abc123.mp4"));
  assert.equal(privateMediaPath("weekly-video/abc123.jpg.part"), join(privateMediaDir(), "weekly-video", "abc123.jpg.part"));
  assert.throws(() => privateMediaPath("weekly-video/../x.mp4"));
  assert.throws(() => privateMediaPath("weekly-video/abc.png"));
  assert.throws(() => privateMediaPath("weekly-video/abc.mp4.part.part"));
  assert.throws(() => privateMediaPath("smm-media/abc.mp4.part"));
});

test("renderAttemptsExhausted: 3 выдачи — можно, 4-ю не делаем", async () => {
  const { renderAttemptsExhausted, MAX_RENDER_ATTEMPTS } = await import("./chunks");
  assert.equal(MAX_RENDER_ATTEMPTS, 3);
  for (const n of [0, 1, 2]) assert.equal(renderAttemptsExhausted(n), false, String(n));
  for (const n of [3, 4, 10]) assert.equal(renderAttemptsExhausted(n), true, String(n));
});
