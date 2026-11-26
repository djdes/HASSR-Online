import assert from "node:assert/strict";
import test from "node:test";

import {
  installStaleCopyFetch,
  registerStaleCopyBase,
  resetStaleCopyBasesForTest,
  setStaleCopyConflictHandler,
  withStaleEntryBase,
} from "./journal-stale-copy.client";
import { STALE_EMPTY_HASH, buildEntryDataDigest, buildEntryDigests, buildStaleDigest } from "./stale-copy-merge";

type Call = { url: string; init?: RequestInit };
const calls: Call[] = [];
const responders: Array<(call: Call) => Response> = [];

// Браузер без DOM: только fetch и location, которыми пользуется модуль.
const fakeWindow = {
  location: { href: "http://localhost/journals/acceptance/documents/doc1", origin: "http://localhost" },
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    const respond = responders.shift();
    return respond ? respond(call) : Response.json({ ok: true });
  },
};
(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;
installStaleCopyFetch();

function sentBody(index: number): Record<string, unknown> {
  return JSON.parse(String(calls[index].init?.body)) as Record<string, unknown>;
}

function reset() {
  resetStaleCopyBasesForTest();
  calls.length = 0;
  responders.length = 0;
}

const loaded = { rows: [{ id: "a", productName: "Молоко" }] };

test("сохранение конфига со страницы документа несёт отпечаток загруженного", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", revision: 1, config: buildStaleDigest(loaded), entries: null });
  await window.fetch("/api/journal-documents/doc1", {
    method: "PATCH",
    body: JSON.stringify({ title: "Т", config: { rows: [] } }),
  });
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));
  assert.equal(sentBody(0).title, "Т");
});

test("второе сохранение ждёт ответа на первое и берёт базу из него", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", revision: 1, config: buildStaleDigest(loaded), entries: null });
  const afterFirst = buildStaleDigest({ rows: [{ id: "a", productName: "Сыр" }] });
  responders.push(() => Response.json({ document: { updatedAt: new Date(2).toISOString() }, baseDigest: afterFirst }));
  // Оба запроса уходят сразу, без ожидания — как автосохранение при наборе.
  const one = window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  const two = window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  await Promise.all([one, two]);
  assert.equal(calls.length, 2);
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));
  assert.deepEqual(sentBody(1).baseDigest, afterFirst);
});

test("рендер старее базы из ответа её не перебивает, новее — перебивает", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", revision: 1, config: buildStaleDigest(loaded), entries: null });
  const fromSave = buildStaleDigest({ rows: [] });
  responders.push(() => Response.json({ document: { updatedAt: new Date(5).toISOString() }, baseDigest: fromSave }));
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  registerStaleCopyBase({ documentId: "doc1", revision: 3, config: buildStaleDigest(loaded), entries: null });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  assert.deepEqual(sentBody(1).baseDigest, fromSave);
  const fresh = buildStaleDigest({ rows: [{ id: "z" }] });
  registerStaleCopyBase({ documentId: "doc1", revision: 9, config: fresh, entries: null });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  assert.deepEqual(sentBody(2).baseDigest, fresh);
});

test("409 DOCUMENT_CHANGED показывается обработчиком, ответ клиенту приходит как есть", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", revision: 1, config: buildStaleDigest(loaded), entries: null });
  const messages: Array<string | null> = [];
  setStaleCopyConflictHandler((message) => messages.push(message));
  responders.push(() => Response.json({ code: "DOCUMENT_CHANGED", error: "Изменили в другом месте" }, { status: 409 }));
  const response = await window.fetch("/api/journal-documents/doc1", {
    method: "PATCH",
    body: JSON.stringify({ config: { rows: [] } }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { code: "DOCUMENT_CHANGED", error: "Изменили в другом месте" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(messages, ["Изменили в другом месте"]);
});

test("чужие документы, другие адреса, keepalive и тела не-JSON не трогаются", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", revision: 1, config: buildStaleDigest(loaded), entries: null });
  const body = JSON.stringify({ config: { rows: [] } });
  await window.fetch("/api/journal-documents/doc2", { method: "PATCH", body });
  await window.fetch("/api/journal-documents/doc1/pdf", { method: "PATCH", body });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body, keepalive: true });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: "не json" });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ status: "closed" }) });
  for (let index = 0; index < calls.length; index += 1) {
    const sent = String(calls[index].init?.body);
    assert.ok(!sent.includes("baseDigest"), `запрос ${index} изменён`);
  }
});

test("запись: база — как её загрузила страница; новой записи — пустая; после сохранения — отправленное", async () => {
  reset();
  const day = new Date("2026-11-26T00:00:00Z");
  const data = { temperatures: { A: 3, B: null } };
  registerStaleCopyBase({
    documentId: "doc1",
    revision: 1,
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data }]),
  });
  const first = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { temperatures: { A: 5, B: null } },
  }) as Record<string, unknown>;
  assert.deepEqual(first.baseData, buildEntryDataDigest(data));

  const second = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { temperatures: { A: null, B: null } },
  }) as Record<string, unknown>;
  assert.deepEqual(second.baseData, buildEntryDataDigest({ temperatures: { A: 5, B: null } }));

  const fresh = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u2",
    date: "2026-11-26",
    data: { temperatures: { A: 1 } },
  }) as Record<string, unknown>;
  assert.equal(fresh.baseData, STALE_EMPTY_HASH);
});

test("штрих по сетке: база у каждой ячейки; уже снятая база не перезаписывается", async () => {
  reset();
  registerStaleCopyBase({
    documentId: "doc1",
    revision: 1,
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: "2026-11-25", data: { status: "day_off" } }]),
  });
  await window.fetch("/api/journal-documents/doc1/entries/bulk", {
    method: "POST",
    body: JSON.stringify({
      items: [
        { employeeId: "u1", date: "2026-11-25", data: { status: "vacation" } },
        { employeeId: "u1", date: "2026-11-26", data: { status: "vacation" }, baseData: "x1" },
      ],
    }),
  });
  const items = sentBody(0).items as Array<Record<string, unknown>>;
  assert.deepEqual(items[0].baseData, buildEntryDataDigest({ status: "day_off" }));
  assert.equal(items[1].baseData, "x1");
});

test("без регистрации документа записи уходят как раньше", () => {
  reset();
  const body = { employeeId: "u1", date: "2026-11-26", data: { a: 1 } };
  assert.equal(withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", body), body);
});

test("удалённая с этой страницы запись: база пустая — введённое заново не теряется", async () => {
  reset();
  const data = { temperatures: { A: 3 } };
  registerStaleCopyBase({
    documentId: "doc1",
    revision: 1,
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: "2026-11-26", data }]),
  });
  await window.fetch("/api/journal-documents/doc1/entries", { method: "DELETE", body: JSON.stringify({ ids: ["e1"] }) });
  assert.equal(String(calls[0].init?.body), JSON.stringify({ ids: ["e1"] }));
  const again = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data,
  }) as Record<string, unknown>;
  assert.equal(again.baseData, STALE_EMPTY_HASH);
});
