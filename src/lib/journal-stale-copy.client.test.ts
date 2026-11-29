import assert from "node:assert/strict";
import test from "node:test";

import {
  getStaleCopyGeneration,
  installStaleCopyFetch,
  registerStaleCopyBase,
  releaseStaleEntryBase,
  subscribeStaleCopyGeneration,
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

// --- Ревью #376 (2026-11-29) ---

test("быстрое «поставил → снял»: второе сохранение идёт от первого, а не от загрузки", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  // Оба запроса уходят до ответа на первый (двойной щелчок, Ctrl+Z после штриха).
  const first = putEntry({ status: "healthy" });
  const second = putEntry({ status: null });
  await Promise.all([first, second]);
  assert.equal(sentBody(0).baseData, STALE_EMPTY_HASH);
  assert.deepEqual(sentBody(1).baseData, buildEntryDataDigest({ status: "healthy" }));
});

test("A → B → A подряд: второе сохранение несёт базу B", async () => {
  reset();
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data: { status: "A" } }]),
  });
  await Promise.all([putEntry({ status: "B" }), putEntry({ status: "A" })]);
  assert.deepEqual(sentBody(0).baseData, buildEntryDataDigest({ status: "A" }));
  assert.deepEqual(sentBody(1).baseData, buildEntryDataDigest({ status: "B" }));
});

test("отказ сервера возвращает базу, только если её не сдвинуло следующее сохранение", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  responders.push(() => Response.json({ error: "locked" }, { status: 403 }));
  const first = putEntry({ status: "healthy" });
  const second = putEntry({ status: "sick_leave" });
  await Promise.all([first, second]);
  await tick();
  // Третье сохранение — от второго (принятого), а не от отклонённого первого и не от пустой базы.
  await putEntry({ status: "vacation" });
  assert.deepEqual(sentBody(2).baseData, buildEntryDataDigest({ status: "sick_leave" }));
});

test("офлайн: правка, поставленная в очередь, сдвигает базу — следующая правка той же клетки идёт от неё", () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  const queuedOne = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { status: "healthy" },
  }) as Record<string, unknown>;
  const queuedTwo = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { status: null },
  }) as Record<string, unknown>;
  assert.equal(queuedOne.baseData, STALE_EMPTY_HASH);
  assert.deepEqual(queuedTwo.baseData, buildEntryDataDigest({ status: "healthy" }));
});

test("офлайн: обрыв у первой попытки с очередью базу не откатывает; повтор из очереди при отказе — тоже", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  const body = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { status: "healthy" },
  });
  responders.push(() => {
    throw new TypeError("Failed to fetch");
  });
  await window
    .fetch("/api/journal-documents/doc1/entries", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Offline-Fallback": "1" },
      body: JSON.stringify(body),
    })
    .catch(() => null);
  responders.push(() => Response.json({ error: "x" }, { status: 500 }));
  await window.fetch("/api/journal-documents/doc1/entries", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "q1" },
    body: JSON.stringify(body),
  });
  await putEntry({ status: null });
  assert.deepEqual(sentBody(2).baseData, buildEntryDataDigest({ status: "healthy" }));
});

test("обрыв сети у обычного сохранения (без очереди) базу возвращает", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  responders.push(() => {
    throw new TypeError("Failed to fetch");
  });
  await putEntry({ status: "healthy" }).catch(() => null);
  await putEntry({ status: "healthy" });
  assert.equal(sentBody(1).baseData, STALE_EMPTY_HASH);
});

test("штрих с запертыми днями: база возвращается только у пропущенных клеток (skippedKeys)", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  responders.push(() => Response.json({ saved: 1, skipped: 1, skippedKeys: ["u2|2026-11-26"] }));
  await window.fetch("/api/journal-documents/doc1/entries/bulk", {
    method: "POST",
    body: JSON.stringify({
      items: [
        { employeeId: "u1", date: "2026-11-26", data: { status: "healthy" } },
        { employeeId: "u2", date: "2026-11-26", data: { status: "healthy" } },
      ],
    }),
  });
  await tick();
  await putEntry({ status: null }, "u1");
  await putEntry({ status: null }, "u2");
  assert.deepEqual(sentBody(1).baseData, buildEntryDataDigest({ status: "healthy" }));
  assert.equal(sentBody(2).baseData, STALE_EMPTY_HASH);
});

test("своё действие страницы (добавить оборудование, автозаполнение) — следующий рендер становится базой", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: {} });
  const withEquipment = { rows: [...loaded.rows, { id: "eq2", productName: "Морозильник" }] };
  await window.fetch("/api/journal-documents/doc1/cold-equipment", {
    method: "POST",
    body: JSON.stringify({ action: "save_equipment", item: { id: "eq2" } }),
  });
  // router.refresh() после действия: новый рендер с оборудованием и записью автозаполнения.
  registerStaleCopyBase({
    documentId: "doc1",
    config: buildStaleDigest(withEquipment),
    entries: buildEntryDigests([{ id: "e9", employeeId: "u1", date: day, data: { status: "healthy" } }]),
  });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  await putEntry({ status: null });
  assert.deepEqual(sentBody(1).baseDigest, buildStaleDigest(withEquipment));
  assert.deepEqual(sentBody(2).baseData, buildEntryDataDigest({ status: "healthy" }));
});

test("синхронизация задач TasksFlow со страницы — тоже своё действие; чужой адрес и отказ — нет", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  responders.push(() => Response.json({ error: "x" }, { status: 500 }));
  await window.fetch("/api/journal-documents/doc1/staff", { method: "POST", body: JSON.stringify({ action: "apply_auto_fill" }) });
  await window.fetch("/api/me/notices", { method: "POST", body: "{}" });
  const fresh = { rows: [{ id: "a", productName: "Кефир" }] };
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(fresh), entries: null });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  assert.deepEqual(sentBody(2).baseDigest, buildStaleDigest(loaded));
  await window.fetch("/api/integrations/tasksflow/sync-tasks", { method: "POST" });
  await tick(); // ответ на прошлое сохранение конфига обработан — оно больше не «в полёте»
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(fresh), entries: null });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  assert.deepEqual(sentBody(4).baseDigest, buildStaleDigest(fresh));
});

test("ответ с baseDigest: null — дальше конфиг сохраняется без базы (по-старому)", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: null });
  responders.push(() => Response.json({ document: {}, baseDigest: null }));
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  await window.fetch("/api/journal-documents/doc1", { method: "PATCH", body: JSON.stringify({ config: loaded }) });
  assert.equal(sentBody(1).baseDigest, undefined);
});

// --- Повторное ревью #376 (2026-11-29) ---

test("пересборка базы после своего действия поднимает поколение — клиент журнала перемонтируется; живое обновление — нет", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: {} });
  let notified = 0;
  const unsubscribe = subscribeStaleCopyGeneration(() => {
    notified += 1;
  });
  const before = getStaleCopyGeneration("doc1");
  // Живое обновление от других: база и поколение прежние.
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest({ rows: [] }), entries: {} });
  assert.equal(getStaleCopyGeneration("doc1"), before);
  // Своё действие и рендер после него: новая база и новое поколение.
  await window.fetch("/api/journal-documents/doc1/cold-equipment", { method: "POST", body: "{}" });
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest({ rows: [] }), entries: {} });
  assert.equal(getStaleCopyGeneration("doc1"), before + 1);
  assert.equal(notified, 1);
  unsubscribe();
});

test("A → B → A: поздний отказ первой отправки не откатывает базу, сдвинутую третьей", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  let failFirst: (response: Response) => void = () => {};
  const firstReply = new Promise<Response>((resolve) => {
    failFirst = resolve;
  });
  responders.push(() => firstReply as unknown as Response);
  const one = putEntry({ status: "A" });
  await putEntry({ status: "B" });
  await putEntry({ status: "A" });
  failFirst(Response.json({ error: "x" }, { status: 500 }));
  await one;
  await tick();
  await putEntry({ status: null });
  // База — третья отправка (A), а не пустая база загрузки.
  assert.deepEqual(sentBody(3).baseData, buildEntryDataDigest({ status: "A" }));
});

test("тело для очереди, которое не удалось ни отправить, ни положить в очередь: база клетки возвращается", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  const body = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    employeeId: "u1",
    date: "2026-11-26",
    data: { status: "healthy" },
  });
  releaseStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", body);
  await putEntry({ status: "healthy" });
  assert.equal(sentBody(0).baseData, STALE_EMPTY_HASH);
});

// --- Третья проверка #376 (2026-11-29) ---

test("синхронизация задач на монтировании без изменений не перемонтирует клиент — цикла нет", async () => {
  reset();
  const base = buildStaleDigest(loaded);
  registerStaleCopyBase({ documentId: "doc1", config: base, entries: {} });
  const start = getStaleCopyGeneration("doc1");
  // Клиент уборки на монтировании: синхронизация задач, затем router.refresh() — рендер тот же.
  for (let round = 0; round < 5; round += 1) {
    await window.fetch("/api/integrations/tasksflow/sync-tasks", { method: "POST" });
    registerStaleCopyBase({ documentId: "doc1", config: base, entries: {} });
  }
  assert.equal(getStaleCopyGeneration("doc1"), start);
});

test("синхронизация, которая изменила документ, перемонтирует ровно один раз", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: buildStaleDigest(loaded), entries: {} });
  const start = getStaleCopyGeneration("doc1");
  const synced = buildStaleDigest({ rows: [{ id: "a", productName: "Молоко", done: true }] });
  for (let round = 0; round < 4; round += 1) {
    await window.fetch("/api/integrations/tasksflow/sync-tasks", { method: "POST" });
    registerStaleCopyBase({ documentId: "doc1", config: synced, entries: {} });
  }
  assert.equal(getStaleCopyGeneration("doc1"), start + 1);
});

test("пока сохранение страницы в полёте, база не пересобирается — ждёт следующего рендера", async () => {
  reset();
  registerStaleCopyBase({ documentId: "doc1", config: null, entries: {} });
  let reply: (response: Response) => void = () => {};
  responders.push(() => Response.json({ ok: true }));
  await window.fetch("/api/journal-documents/doc1/staff", { method: "POST", body: "{}" });
  responders.push(() => new Promise<Response>((resolve) => (reply = resolve)) as unknown as Response);
  const pendingSave = putEntry({ status: "healthy" });
  const before = getStaleCopyGeneration("doc1");
  // Рендер, прочитанный до записи сохранения: без значения клетки.
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e2", employeeId: "u2", date: day, data: { status: "auto" } }]),
  });
  assert.equal(getStaleCopyGeneration("doc1"), before);
  reply(Response.json({ ok: true }));
  await pendingSave;
  await tick();
  // Следующий рендер — уже после сохранения: теперь пересборка.
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([
      { id: "e1", employeeId: "u1", date: day, data: { status: "healthy" } },
      { id: "e2", employeeId: "u2", date: day, data: { status: "auto" } },
    ]),
  });
  assert.equal(getStaleCopyGeneration("doc1"), before + 1);
});

test("перенос строки, не попавший ни на сервер, ни в очередь: базы обеих клеток возвращаются", async () => {
  reset();
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data: { status: "healthy" } }]),
  });
  const body = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    entryId: "e1",
    employeeId: "u2",
    date: "2026-11-26",
    data: { status: "healthy" },
  });
  releaseStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", body);
  await putEntry({ status: "sick_leave" }, "u1");
  await putEntry({ status: "sick_leave" }, "u2");
  assert.deepEqual(sentBody(0).baseData, buildEntryDataDigest({ status: "healthy" }));
  assert.equal(sentBody(1).baseData, STALE_EMPTY_HASH);
});

test("перенос строки, отклонённый сервером на первой попытке офлайн-обёртки: базы возвращаются в свои клетки", async () => {
  reset();
  registerStaleCopyBase({
    documentId: "doc1",
    config: null,
    entries: buildEntryDigests([{ id: "e1", employeeId: "u1", date: day, data: { status: "healthy" } }]),
  });
  const body = withStaleEntryBase("PUT", "/api/journal-documents/doc1/entries", {
    entryId: "e1",
    employeeId: "u2",
    date: "2026-11-26",
    data: { status: "healthy" },
  });
  responders.push(() => Response.json({ error: "x", code: "FORBIDDEN" }, { status: 403 }));
  await window.fetch("/api/journal-documents/doc1/entries", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Offline-Fallback": "1" },
    body: JSON.stringify(body),
  });
  await putEntry({ status: "sick_leave" }, "u1");
  await putEntry({ status: "sick_leave" }, "u2");
  assert.deepEqual(sentBody(1).baseData, buildEntryDataDigest({ status: "healthy" }));
  assert.equal(sentBody(2).baseData, STALE_EMPTY_HASH);
});
