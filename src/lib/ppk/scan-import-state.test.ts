import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SCAN_CLAIM_STALE_MS,
  SCAN_ENQUEUE_GIVE_UP_MS,
  SCAN_QUEUE_TIMEOUT_MS,
  applyJobOutcome,
  claimScanBatch,
  markScanBatchQueued,
  newScanImportState,
  nextScanStep,
  parseScanImportState,
  previousSectionFor,
  releaseScanBatch,
  scanImportView,
  startScanState,
  type ScanImportState,
} from "./scan-import-state";

const T0 = Date.parse("2026-12-05T10:00:00.000Z");

function running(pageCount: number): ScanImportState {
  const state = newScanImportState({ id: "imp12345", createdById: "u1", now: T0 });
  state.files = [{ name: "ppk.pdf", pages: pageCount }];
  state.pages = Array.from({ length: pageCount }, (_, i) => `${String(i + 1).padStart(3, "0")}.jpg`);
  return startScanState(state, T0);
}

function queued(state: ScanImportState, index: number, now = T0): ScanImportState {
  return markScanBatchQueued(claimScanBatch(state, index, now), index, `job-${index}`, [`img-${index}`], now);
}

const reply = (lastSection: string | null, products: string[] = []) =>
  JSON.stringify({ lastSection, sections: { products: products.map((name) => ({ name })) } });

test("старт: пачки по 4 страницы, статус running", () => {
  const state = running(9);
  assert.equal(state.status, "running");
  assert.deepEqual(state.batches.map((b) => [b.from, b.to, b.status]), [
    [0, 3, "pending"],
    [4, 7, "pending"],
    [8, 8, "pending"],
  ]);
  assert.equal(state.results.length, 3);
});

test("шаг: пачка pending → enqueue, queued → poll, строго по очереди", () => {
  let state = running(9);
  assert.deepEqual(nextScanStep(state, T0), { kind: "enqueue", index: 0 });
  state = queued(state, 0);
  assert.equal(state.batches[0].attempts, 1);
  assert.deepEqual(nextScanStep(state, T0 + 1000), { kind: "poll", index: 0 });
  state = applyJobOutcome(state, 0, { status: "succeeded", text: reply("hazards", ["Борщ"]) }, T0 + 2000);
  assert.equal(state.batches[0].status, "done");
  assert.equal(state.results[0]?.sections.products[0].name, "Борщ");
  assert.deepEqual(nextScanStep(state, T0 + 3000), { kind: "enqueue", index: 1 });
  assert.equal(previousSectionFor(state, 1), "hazards");
  assert.equal(previousSectionFor(state, 0), null);
});

test("шаг: занятая другой вкладкой пачка ждёт, через 2 минуты считается свободной", () => {
  const state = claimScanBatch(running(4), 0, T0);
  assert.equal(state.batches[0].status, "queuing");
  assert.deepEqual(nextScanStep(state, T0 + 10_000), { kind: "idle" });
  assert.deepEqual(nextScanStep(state, T0 + SCAN_CLAIM_STALE_MS + 1), { kind: "enqueue", index: 0 });
  const released = releaseScanBatch(state, 0, T0 + 1);
  assert.equal(released.batches[0].status, "pending");
  assert.equal(released.batches[0].attempts, 0);
});

test("ответ: сломанный JSON — пачка ставится заново один раз, потом failed", () => {
  let state = queued(running(4), 0);
  state = applyJobOutcome(state, 0, { status: "succeeded", text: "не могу прочитать" }, T0 + 1000);
  assert.equal(state.batches[0].status, "pending");
  assert.equal(state.batches[0].jobId, null);
  assert.deepEqual(state.batches[0].images, []);
  assert.equal(state.status, "running");
  state = queued(state, 0, T0 + 2000);
  assert.equal(state.batches[0].attempts, 2);
  state = applyJobOutcome(state, 0, { status: "succeeded", text: "{}" }, T0 + 3000);
  assert.equal(state.batches[0].status, "failed");
  assert.equal(state.batches[0].error, "scan_reply_invalid");
  // Единственная пачка упала — импорт завершён с ошибкой.
  assert.equal(state.status, "failed");
  assert.equal(state.error, "all_batches_failed");
});

test("ответ: wrong_worker останавливает импорт сразу — воркер не обновлён", () => {
  let state = queued(running(9), 0);
  state = applyJobOutcome(state, 0, { status: "failed", error: "wrong_worker:wesetup_ppk_import" }, T0 + 1000);
  assert.equal(state.status, "failed");
  assert.equal(state.error, "worker_outdated");
  assert.equal(state.batches[0].status, "failed");
  assert.deepEqual(nextScanStep(state, T0 + 2000), { kind: "idle" });
});

test("ожидание: пачка в очереди дольше 20 минут — повтор, затем failed, импорт идёт дальше", () => {
  let state = queued(running(5), 0);
  state = applyJobOutcome(state, 0, { status: "waiting" }, T0 + SCAN_QUEUE_TIMEOUT_MS - 1);
  assert.equal(state.batches[0].status, "queued");
  state = applyJobOutcome(state, 0, { status: "waiting" }, T0 + SCAN_QUEUE_TIMEOUT_MS + 1);
  assert.equal(state.batches[0].status, "pending");
  const t1 = T0 + SCAN_QUEUE_TIMEOUT_MS + 2;
  state = queued(state, 0, t1);
  state = applyJobOutcome(state, 0, { status: "failed", error: "vision:download_failed" }, t1 + 1000);
  assert.equal(state.batches[0].status, "failed");
  assert.equal(state.batches[0].error, "vision:download_failed");
  assert.equal(state.status, "running");
  assert.deepEqual(nextScanStep(state, t1 + 2000), { kind: "enqueue", index: 1 });
});

test("финиш: последняя пачка готова — ready, если хоть одна пачка done", () => {
  let state = running(5);
  state = queued(state, 0);
  state = applyJobOutcome(state, 0, { status: "failed", error: "x" }, T0 + 1);
  state = queued(state, 0, T0 + 2);
  state = applyJobOutcome(state, 0, { status: "failed", error: "x" }, T0 + 3);
  state = queued(state, 1, T0 + 4);
  state = applyJobOutcome(state, 1, { status: "succeeded", text: reply(null, ["Салат"]) }, T0 + 5);
  assert.equal(state.status, "ready");
  assert.equal(state.error, null);
  assert.deepEqual(nextScanStep(state, T0 + 6), { kind: "idle" });
  // Раздел предыдущей пачки ищется по последней распознанной.
  const view = scanImportView(state);
  assert.equal(view.status, "ready");
  assert.equal(view.pageCount, 5);
  assert.equal(view.pagesDone, 5);
  assert.deepEqual(view.failedPages, [{ from: 1, to: 4 }]);
});

test("шаг: running без незавершённых пачек — finish", () => {
  const state = running(4);
  state.batches[0].status = "done";
  assert.deepEqual(nextScanStep(state, T0), { kind: "finish" });
});

test("хранение: состояние переживает JSON, мусор — null", () => {
  let state = queued(running(5), 0);
  state = applyJobOutcome(state, 0, { status: "succeeded", text: reply("products", ["Борщ"]) }, T0 + 1);
  const restored = parseScanImportState(JSON.stringify(state));
  assert.ok(restored);
  assert.deepEqual(restored, state);
  assert.equal(parseScanImportState("{"), null);
  assert.equal(parseScanImportState(JSON.stringify({ v: 2 })), null);
});

test("очередь отвечает ошибкой дольше SCAN_ENQUEUE_GIVE_UP_MS — импорт останавливается с queue_unavailable, а не крутится вечно", () => {
  let state = running(4);
  state = releaseScanBatch(claimScanBatch(state, 0, T0), 0, T0);
  assert.equal(state.status, "running");
  assert.equal(state.batches[0].status, "pending");
  state = releaseScanBatch(claimScanBatch(state, 0, T0 + 60_000), 0, T0 + SCAN_ENQUEUE_GIVE_UP_MS - 1);
  assert.equal(state.status, "running", "раньше срока — ещё пробуем");
  state = releaseScanBatch(claimScanBatch(state, 0, T0 + SCAN_ENQUEUE_GIVE_UP_MS), 0, T0 + SCAN_ENQUEUE_GIVE_UP_MS);
  assert.equal(state.status, "failed");
  assert.equal(state.error, "queue_unavailable");
  assert.equal(nextScanStep(state, T0 + SCAN_ENQUEUE_GIVE_UP_MS).kind, "idle");
});

test("успешная постановка сбрасывает счёт ошибок очереди", () => {
  let state = running(8);
  state = releaseScanBatch(claimScanBatch(state, 0, T0), 0, T0);
  state = queued(state, 0, T0 + 1000);
  state = applyJobOutcome(state, 0, { status: "succeeded", text: reply("products") }, T0 + 2000);
  // the next batch fails to enqueue much later: its own clock starts now
  const later = T0 + SCAN_ENQUEUE_GIVE_UP_MS * 3;
  state = releaseScanBatch(claimScanBatch(state, 1, later), 1, later);
  assert.equal(state.status, "running");
  const parsed = parseScanImportState(JSON.stringify(state));
  assert.ok(parsed, "состояние с новым полем читается обратно");
});
