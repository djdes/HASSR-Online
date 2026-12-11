import assert from "node:assert/strict";
import test from "node:test";
import { settlePublishing } from "./state";
import { privacyOutcome, transferYoutube, youtubeVideoUrl, type UploadReply } from "./youtube-upload";

const reply = (status: number, range: string | null = null, data: unknown = {}): UploadReply => ({
  status,
  headers: { get: () => range },
  json: async () => data,
});

test("сессия уже завершена: complete без PUT байтов", async () => {
  let reads = 0;
  let complete = 0;
  await transferYoutube({
    size: 100,
    request: async (range, body) => {
      assert.equal(range, "bytes */100");
      assert.equal(body.length, 0);
      return reply(200, null, { id: "existing-video" });
    },
    read: async () => {
      reads++;
      return Buffer.alloc(100);
    },
    progress: async () => {},
    complete: async (data) => {
      assert.deepEqual(data, { id: "existing-video" });
      complete++;
    },
  });
  assert.equal(reads, 0);
  assert.equal(complete, 1);
});

test("частичная загрузка продолжается с подтверждённого байта", async () => {
  const calls: string[] = [];
  let completed = false;
  await transferYoutube({
    size: 100,
    request: async (range, body) => {
      calls.push(range);
      if (calls.length === 1) return reply(308, "bytes=0-39");
      assert.equal(body.length, 60);
      return reply(201, null, { id: "new-video" });
    },
    read: async (offset, length) => {
      assert.equal(offset, 40);
      return Buffer.alloc(length);
    },
    progress: async () => {},
    complete: async () => {
      completed = true;
    },
  });
  assert.deepEqual(calls, ["bytes */100", "bytes 40-99/100"]);
  assert.equal(completed, true);
});

test("неверный Range, отказ и потеря ответа — ошибка без новой загрузки", async () => {
  for (const response of [reply(410), reply(308, "bytes=0-200"), reply(308, "not-a-range")]) {
    let requests = 0;
    await assert.rejects(
      transferYoutube({
        size: 100,
        request: async () => {
          requests++;
          return response;
        },
        read: async () => Buffer.alloc(100),
        progress: async () => {},
        complete: async () => assert.fail("not confirmed"),
      }),
    );
    assert.equal(requests, 1);
  }
  let requests = 0;
  await assert.rejects(
    transferYoutube({
      size: 100,
      request: async () => {
        requests++;
        if (requests === 1) return reply(308);
        throw new Error("network lost after PUT");
      },
      read: async () => Buffer.alloc(100),
      progress: async () => {},
      complete: async () => assert.fail("not confirmed"),
    }),
  );
  assert.equal(requests, 2);
});

test("privacyOutcome: private от Google — forced-private", () => {
  assert.equal(privacyOutcome("public", "private"), "forced-private");
  assert.equal(privacyOutcome("public", "unlisted"), "forced-private");
  assert.equal(privacyOutcome("public", undefined), "forced-private");
  assert.equal(privacyOutcome("public", "public"), "published");
});

test("youtubeVideoUrl: ссылка зависит от исхода", () => {
  assert.equal(youtubeVideoUrl("abc123XYZ_-", "published"), "https://www.youtube.com/watch?v=abc123XYZ_-");
  assert.equal(youtubeVideoUrl("abc123XYZ_-", "forced-private"), "https://studio.youtube.com/video/abc123XYZ_-/edit");
});

test("settlePublishing: обе площадки закончили — published с publishedAt", () => {
  assert.deepEqual(settlePublishing("publishing", { status: "published" }, { status: "published" }), { status: "published", setPublishedAt: true });
  assert.deepEqual(settlePublishing("publishing", { status: "forced-private" }, { status: "published" }), { status: "published", setPublishedAt: true });
});

test("settlePublishing: площадка ещё в работе — не трогаем", () => {
  assert.equal(settlePublishing("publishing", { status: "published" }, { status: "uploading" }), null);
  assert.equal(settlePublishing("publishing", { status: "queued" }, { status: "published" }), null);
});

test("settlePublishing: сбой без работающих площадок — обратно в review; чужие статусы не трогаем", () => {
  assert.deepEqual(settlePublishing("publishing", { status: "uncertain" }, { status: "published" }), { status: "review", setPublishedAt: false });
  assert.equal(settlePublishing("review", { status: "published" }, { status: "published" }), null);
  assert.equal(settlePublishing("published", { status: "published" }, null), null);
});

test("404/410 на проверке сессии: понятная ошибка, байты не шлём", async () => {
  for (const status of [404, 410]) {
    let calls = 0;
    await assert.rejects(
      transferYoutube({
        size: 100,
        request: async () => {
          calls++;
          return reply(status);
        },
        read: async () => Buffer.alloc(100),
        progress: async () => {},
        complete: async () => {},
      }),
      /Сессия загрузки YouTube истекла — проверьте Studio/,
    );
    assert.equal(calls, 1);
  }
});
