import { test } from "node:test";
import assert from "node:assert/strict";
import { createSimilarwebMatrixCache } from "./similarweb-matrix-cache";
import type { SimilarwebMatrixResponse } from "./types";

function matrix(error: string | null = null): SimilarwebMatrixResponse {
  return { snapshots: [], priorityMatrix: [], topvisor: { configured: true, error } };
}

test("returning within five minutes reuses the matrix without fetching", async () => {
  let time = 0;
  const cache = createSimilarwebMatrixCache(() => time);
  const data = matrix();
  await cache.load("root", async () => data);
  time = 299_999;
  assert.equal(cache.peek("root"), data);
  assert.equal(await cache.load("root", async () => { throw Error("unexpected GET"); }), data);
});

test("stale data remains available during refresh and is replaced on success", async () => {
  let time = 0;
  const cache = createSimilarwebMatrixCache(() => time);
  const old = matrix();
  const updated = matrix("updated");
  await cache.load("root", async () => old);
  time = 300_000;
  let resolve!: (value: SimilarwebMatrixResponse) => void;
  const refresh = cache.load("root", () => new Promise((r) => { resolve = r; }));
  assert.equal(cache.peek("root"), old);
  resolve(updated);
  await refresh;
  assert.equal(cache.peek("root"), updated);
});

test("concurrent mounts share the same request", async () => {
  const cache = createSimilarwebMatrixCache();
  let calls = 0;
  const fetchMatrix = async () => { calls++; return matrix(); };
  const [a, b] = await Promise.all([cache.load("root", fetchMatrix), cache.load("root", fetchMatrix)]);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test("forced mutation/manual refresh bypasses fresh data and older requests", async () => {
  const cache = createSimilarwebMatrixCache();
  let resolve!: (value: SimilarwebMatrixResponse) => void;
  const oldRequest = cache.load("root", () => new Promise((r) => { resolve = r; }));
  const latest = matrix("latest");
  await cache.load("root", async () => latest, true);
  resolve(matrix("obsolete"));
  await oldRequest;
  assert.equal(cache.peek("root"), latest);
  const afterMutation = matrix("mutation");
  await cache.load("root", async () => afterMutation, true);
  assert.equal(cache.peek("root"), afterMutation);
});

test("failed refresh retains data and releases the request for retry", async () => {
  let time = 0;
  const cache = createSimilarwebMatrixCache(() => time);
  const old = matrix();
  await cache.load("root", async () => old);
  time = 300_000;
  await assert.rejects(cache.load("root", async () => { throw Error("offline"); }));
  assert.equal(cache.peek("root"), old);
  const updated = matrix("retry");
  assert.equal(await cache.load("root", async () => updated), updated);
});

test("user change clears cached data and isolates in-flight responses", async () => {
  const cache = createSimilarwebMatrixCache();
  let resolve!: (value: SimilarwebMatrixResponse) => void;
  const first = cache.load("first", () => new Promise((r) => { resolve = r; }));
  assert.equal(cache.peek("second"), null);
  const second = matrix("second");
  await cache.load("second", async () => second);
  resolve(matrix("first"));
  await first;
  assert.equal(cache.peek("second"), second);
  assert.equal(cache.peek("first"), null);
});
