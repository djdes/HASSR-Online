import assert from "node:assert/strict";
import test from "node:test";

import { kioskSyncStatus, kioskWhen, kioskWorkingPoint } from "./kiosk-status";

const base = { online: true, hasData: true, syncing: false, failed: false, pending: 0 };

test("при связи и с данными — «Готова к работе», под ним время обновления и ↻", () => {
  assert.deepEqual(kioskSyncStatus(base), { tone: "ok", title: "ready", detail: "updated", canRefresh: true, spinning: false });
});

test("идёт обновление — галочка остаётся, ↻ крутится и не нажимается", () => {
  assert.deepEqual(kioskSyncStatus({ ...base, syncing: true }), { tone: "ok", title: "ready", detail: "updating", canRefresh: false, spinning: true });
  assert.equal(kioskSyncStatus({ ...base, syncing: true, pending: 2 }).detail, "sending");
});

test("не удалось обновить по кнопке — честно пишем, нажать можно снова", () => {
  const status = kioskSyncStatus({ ...base, failed: true });
  assert.equal(status.detail, "updateFailed");
  assert.equal(status.canRefresh, true);
});

test("без интернета с данными — «Готова к работе без интернета» с зелёной галочкой и ожиданием сети", () => {
  assert.deepEqual(kioskSyncStatus({ ...base, online: false }), {
    tone: "ok",
    title: "readyOffline",
    detail: "waitingNetwork",
    canRefresh: false,
    spinning: false,
  });
  assert.equal(kioskSyncStatus({ ...base, online: false, pending: 3 }).detail, "waitingRecords");
});

test("данных ещё нет: при связи — загружаем, без связи — предупреждение", () => {
  assert.deepEqual(kioskSyncStatus({ ...base, hasData: false }), { tone: "progress", title: "preparing", detail: "loading", canRefresh: true, spinning: true });
  assert.deepEqual(kioskSyncStatus({ ...base, hasData: false, online: false }), { tone: "warn", title: "noNetwork", detail: "notLoaded", canRefresh: false, spinning: false });
});

test("работа без связи не настроена (поручителя нет) — онлайн работает, без связи предупреждение", () => {
  assert.deepEqual(kioskSyncStatus({ ...base, offlineAvailable: false }), { tone: "ok", title: "ready", detail: "offlineOff", canRefresh: false, spinning: false });
  assert.deepEqual(kioskSyncStatus({ ...base, offlineAvailable: false, online: false }), { tone: "warn", title: "noNetwork", detail: "offlineOff", canRefresh: false, spinning: false });
});

test("записи ждут отправки при связи — «Отправляем»", () => {
  assert.equal(kioskSyncStatus({ ...base, pending: 1 }).detail, "sending");
  assert.equal(kioskSyncStatus({ ...base, pending: -4 }).detail, "updated");
});

test("время обновления: сегодня — только время, иначе дата и время", () => {
  const now = new Date(2026, 11, 15, 18, 5).getTime();
  const sameDay = kioskWhen(new Date(2026, 11, 15, 9, 7).getTime(), now, "ru");
  assert.equal(sameDay.today, true);
  assert.equal(sameDay.time, "09:07");
  const earlier = kioskWhen(new Date(2026, 11, 12, 14, 30).getTime(), now, "ru");
  assert.equal(earlier.today, false);
  assert.equal(earlier.date, "12.12");
  assert.equal(earlier.time, "14:30");
});

const a = { id: "a", name: "Кухня" };
const b = { id: "b", name: "Бар" };
const c = { id: "c", name: "Склад" };

test("планшет одного объекта — объект зафиксирован, выбора нет", () => {
  assert.deepEqual(kioskWorkingPoint({ devicePoints: [a], orgPoints: [a, b, c], chosen: "b" }), { pointId: "a", locked: true, choices: [] });
});

test("планшет всей организации — выбор из объектов организации, по умолчанию все", () => {
  assert.deepEqual(kioskWorkingPoint({ devicePoints: [], orgPoints: [a, b], chosen: null }), { pointId: null, locked: false, choices: [a, b] });
  assert.equal(kioskWorkingPoint({ devicePoints: [], orgPoints: [a, b], chosen: "b" }).pointId, "b");
  // Объект удалили или планшет перепривязали — выбор сбрасывается на «все».
  assert.equal(kioskWorkingPoint({ devicePoints: [], orgPoints: [a, b], chosen: "zzz" }).pointId, null);
});

test("планшет нескольких объектов — выбор только из своих", () => {
  const result = kioskWorkingPoint({ devicePoints: [a, b], orgPoints: [a, b, c], chosen: "c" });
  assert.deepEqual(result, { pointId: null, locked: false, choices: [a, b] });
  assert.equal(kioskWorkingPoint({ devicePoints: [a, b], orgPoints: [a, b, c], chosen: "b" }).pointId, "b");
});
