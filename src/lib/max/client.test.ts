import assert from "node:assert/strict";
import test from "node:test";

import { maxSendFile, maxSendMessage } from "./client";

/*
 * Файл в личный чат MAX (2026-12-05, PDF-копия КП): слот загрузки, загрузка
 * файла с токеном бота, сообщение с вложением. Пока MAX обрабатывает файл,
 * он отвечает `attachment.not.ready` — сообщение повторяется с паузами.
 */

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(answers: Array<(call: Call) => Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    };
    calls.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error(`unexpected request ${call.url}`);
    return answer(call);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("file: upload slot, multipart upload with the bot token, then a message with the file token", async () => {
  process.env.MAX_BOT_TOKEN = "max-test-token";
  const { calls, fetchImpl } = fakeFetch([
    () => json(200, { url: "https://upload.max.example/slot-1" }),
    () => json(200, { token: "file-token-1" }),
    () => json(200, { message: { body: { mid: "m1" } } }),
  ]);
  await maxSendFile("chat-42", new Uint8Array([37, 80, 68, 70]), "КП WeSetup.pdf", { fetch: fetchImpl, sleep: async () => {} });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, "https://platform-api2.max.ru/uploads?type=file");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.Authorization, "max-test-token");
  assert.equal(calls[1].url, "https://upload.max.example/slot-1");
  assert.equal(calls[1].headers.Authorization, "max-test-token");
  assert.ok(calls[1].body instanceof FormData);
  const file = (calls[1].body as FormData).get("data") as File;
  assert.equal(file.name, "КП WeSetup.pdf");
  assert.equal(file.size, 4);
  assert.equal(calls[2].url, "https://platform-api2.max.ru/messages?chat_id=chat-42");
  assert.deepEqual(JSON.parse(String(calls[2].body)), { attachments: [{ type: "file", payload: { token: "file-token-1" } }] });
});

test("file: the slot's own token wins; «attachment.not.ready» is retried with pauses, then sent", async () => {
  process.env.MAX_BOT_TOKEN = "max-test-token";
  const pauses: number[] = [];
  const { calls, fetchImpl } = fakeFetch([
    () => json(200, { url: "https://upload.max.example/slot-2", token: "slot-token" }),
    () => json(200, {}),
    () => json(400, { code: "attachment.not.ready", message: "Key: errors.process.attachment.file.not.processed" }),
    () => json(400, { code: "attachment.not.ready" }),
    () => json(200, { message: {} }),
  ]);
  await maxSendFile("chat-42", new Uint8Array([1]), "a.pdf", { fetch: fetchImpl, sleep: async (ms) => void pauses.push(ms) });
  assert.equal(calls.length, 5);
  assert.deepEqual(pauses, [1000, 2000]);
  assert.deepEqual(JSON.parse(String(calls[4].body)).attachments[0].payload, { token: "slot-token" });
});

test("file: other errors and endless «not ready» fail; no token configured — fails before any request", async () => {
  process.env.MAX_BOT_TOKEN = "max-test-token";
  const denied = fakeFetch([() => json(200, { url: "https://upload.max.example/s" }), () => json(200, { token: "t" }), () => json(403, { code: "chat.denied" })]);
  await assert.rejects(maxSendFile("chat-42", new Uint8Array([1]), "a.pdf", { fetch: denied.fetchImpl, sleep: async () => {} }), /403/);
  const notReady = () => json(400, { code: "attachment.not.ready" });
  const endless = fakeFetch([() => json(200, { url: "https://upload.max.example/s" }), () => json(200, { token: "t" }), notReady, notReady, notReady, notReady, notReady]);
  await assert.rejects(maxSendFile("chat-42", new Uint8Array([1]), "a.pdf", { fetch: endless.fetchImpl, sleep: async () => {} }), /400/);
  assert.equal(endless.calls.length, 7, "one try and four retries");
  const noUrl = fakeFetch([() => json(200, {})]);
  await assert.rejects(maxSendFile("chat-42", new Uint8Array([1]), "a.pdf", { fetch: noUrl.fetchImpl, sleep: async () => {} }), /upload URL/);
  process.env.MAX_BOT_TOKEN = "";
  const none = fakeFetch([]);
  await assert.rejects(maxSendFile("chat-42", new Uint8Array([1]), "a.pdf", { fetch: none.fetchImpl }), /not configured/);
  assert.equal(none.calls.length, 0);
});

test("message with formatting: markdown text and a link button", async () => {
  process.env.MAX_BOT_TOKEN = "max-test-token";
  const original = globalThis.fetch;
  const { calls, fetchImpl } = fakeFetch([() => json(200, { message: {} })]);
  globalThis.fetch = fetchImpl;
  try {
    await maxSendMessage("chat-7", { text: "**Цена** и [ссылка](https://wesetup.ru)", buttons: [[{ type: "link", text: "Открыть", url: "https://wesetup.ru/kp/c/x" }]] }, "markdown");
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls[0].url, "https://platform-api2.max.ru/messages?chat_id=chat-7");
  assert.deepEqual(JSON.parse(String(calls[0].body)), {
    text: "**Цена** и [ссылка](https://wesetup.ru)",
    attachments: [{ type: "inline_keyboard", payload: { buttons: [[{ type: "link", text: "Открыть", url: "https://wesetup.ru/kp/c/x" }]] } }],
    format: "markdown",
  });
});
