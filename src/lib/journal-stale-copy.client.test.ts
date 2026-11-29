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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const loaded = { rows: [{ id: "a", productName: "Молоко" }] };
const day = new Date("2026-11-26T00:00:00Z");

function putEntry(data: unknown, employeeId = "u1") {
  return window.fetch("/api/journal-documents/doc1/entries", {
    method: "PUT",
    body: JSON.stringify({ employeeId, date: "2026-11-26", data }),
  });
}

test("сохранение конфига со страницы документа несёт отпечаток загруженного", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  await window.fetch("/api/journal-documents/doc1", {
    method: "PATCH",
    body: JSON.stringify({ title: "Т", config: { rows: [] } }),
  });
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));
  assert.equal(sentBody(0).title, "Т");
});

test("второе сохранение ждёт ответа на первое и берёт базу из него", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  const afterFirst = buildStaleDigest({ rows: [{ id: "a", productName: "Сыр" }] });
  responders.push(() => Response.json({ document: {}, baseDigest: afterFirst }));
  // Оба запроса уходят сразу, без ожидания — как автосохранение при наборе.
  const one = window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  const two = window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  await Promise.all([one, two]);
  assert.equal(calls.length, 2);
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));
  assert.deepEqual(sentBody(1).baseDigest, afterFirst);
});

test("повторный рендер (живое обновление) базу не меняет: клиент мог не взять свежие пропсы", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  // Сервер добавил строку x, страница перерисовалась — но клиент держит старое состояние.
  registerStaleCopyBase({
    documentId: "doc1",
    config: buildStaleDigest({ rows: [...loaded.rows, { id: "x" }] }),
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data: { temperatures: { B: 4 } } }]),
  });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));
  // Записей страница при загрузке не знала — и после рендера их база не появилась.
  await putEntry({ temperatures: { A: 5, B: null } });
  assert.equal(sentBody(1).baseData, undefined);
});

test("снятие при уходе со страницы забывает базу; смена пропсов — нет", async () => {
  reset();
  const unregister = registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  unregister();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest({ rows: [] }), entries: null });
  await tick();
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  assert.deepEqual(sentBody(0).baseDigest, buildStaleDigest(loaded));

  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null })();
  await tick();
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: { rows: [] } }) });
  assert.equal(sentBody(0).baseDigest, undefined);
});

test("409 DOCUMENT_CHANGED показывается обработчиком, ответ клиенту приходит как есть", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  const messages: Array<string | null> = [];
  setStaleCopyConflictHandler((message) => messages.push(message));
  responders.push(() => Response.json({ code: "DOCUMENT_CHANGED", error: "Изменили в другом месте" }, { status: 409 }));
  const response = await window.fetch("/api/journal-documents/doc1", {
    method: "PATCH",
    body: JSON.stringify({ config: { rows: [] } }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { code: "DOCUMENT_CHANGED", error: "Изменили в другом месте" });
  await tick();
  assert.deepEqual(messages, ["Изменили в другом месте"]);
});

test("чужие документы, другие адреса, keepalive и тела не-JSON не трогаются", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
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

test("запись: база — как её загрузила страница; новой записи — пустая; после принятого сохранения — отправленное", async () => {
  reset();
  const data = { temperatures: { A: 3, B: null } };
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data }]),
  });
  await putEntry({ temperatures: { A: 5, B: null } });
  assert.deepEqual(sentBody(0).baseData, buildEntryDataDigest(data));
  await putEntry({ temperatures: { A: null, B: null } });
  assert.deepEqual(sentBody(1).baseData, buildEntryDataDigest({ temperatures: { A: 5, B: null } }));
  await putEntry({ temperatures: { A: 1 } }, "u2");
  assert.equal(sentBody(2).baseData, STALE_EMPTY_HASH);
});

test("запись: отказ сервера базу не сдвигает — повтор той же правки остаётся правкой", async () => {
  reset();
  const data = { status: "healthy", admitted: false };
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data }]),
  });
  responders.push(() => Response.json({ code: "admission_needs_health_answer" }, { status: 409 }));
  await putEntry({ status: "healthy", admitted: true });
  responders.push(() => Response.json({ error: "Прошлые дни закрыты" }, { status: 403 }));
  await putEntry({ status: "healthy", admitted: true });
  await putEntry({ status: "healthy", admitted: true });
  for (const index of [0, 1, 2]) assert.deepEqual(sentBody(index).baseData, buildEntryDataDigest(data));
});

test("штрих по сетке: база у каждой ячейки, уже снятая не перезаписывается; с пропущенными днями база не сдвигается", async () => {
  reset();
  const before = { status: "day_off" };
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: "2026-11-25", data: before }]),
  });
  const paint = (status: string) =>
    window.fetch("/api/journal-documents/doc1/entries/bulk", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { employeeId: "u1", date: "2026-11-25", data: { status } },
          { employeeId: "u1", date: "2026-11-26", data: { status }, baseData: "x1" },
        ],
      }),
    });
  responders.push(() => Response.json({ saved: 1, skipped: 1, reason: "past_day_locked" }));
  await paint("vacation");
  await tick();
  const items = sentBody(0).items as Array<Record<string, unknown>>;
  assert.deepEqual(items[0].baseData, buildEntryDataDigest(before));
  assert.equal(items[1].baseData, "x1");
  responders.push(() => Response.json({ saved: 2, skipped: 0 }));
  await paint("sick");
  await tick();
  assert.deepEqual((sentBody(1).items as Array<Record<string, unknown>>)[0].baseData, buildEntryDataDigest(before));
  await paint("day_off");
  assert.deepEqual((sentBody(2).items as Array<Record<string, unknown>>)[0].baseData, buildEntryDataDigest({ status: "sick" }));
});

test("без регистрации документа записи уходят как раньше", () => {
  reset();
  const body = { employeeId: "u1", date: "2026-11-26", data: { a: 1 } };
  assert.equal(withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", body), body);
});

test("офлайн-очередь: база снимается при сохранении, а не при повторе", () => {
  reset();
  const data = { temperatures: { A: 3 } };
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data }]),
  });
  const queued = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { temperatures: { A: 4 } },
  }) as Record<string, unknown>;
  assert.deepEqual(queued.baseData, buildEntryDataDigest(data));
});

test("удалённая с этой страницы запись: база пустая — введённое заново не теряется", async () => {
  reset();
  const data = { temperatures: { A: 3 } };
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: "2026-11-26", data }]),
  });
  await window.fetch("/api/journal-documents/doc1/entries", { method: "DELETE", body: JSON.stringify({ ids: ["e1"] }) });
  assert.equal(String(calls[0].init?.body), JSON.stringify({ ids: ["e1"] }));
  await putEntry(data);
  assert.equal(sentBody(1).baseData, STALE_EMPTY_HASH);
});
