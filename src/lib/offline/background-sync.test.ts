import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { backgroundSyncBridge, runBackgroundSync, type BackgroundSyncDeps } from "./background-sync";
import type { OfflineSyncSummary } from "./types";

function summary(patch: Partial<OfflineSyncSummary> = {}): OfflineSyncSummary {
  return { sent: 0, rejected: 0, conflicts: 0, pending: 0, foreign: 0, ...patch };
}

function deps(patch: Partial<BackgroundSyncDeps> = {}) {
  const reports: string[] = [];
  const calls: string[] = [];
  const base: BackgroundSyncDeps = {
    bridge: { report: (json) => reports.push(json) },
    readPack: async () => ({ userId: "u1" }),
    flush: async (userId) => {
      calls.push(`flush:${userId}`);
      return summary({ sent: 3, pending: 1, rejected: 1, conflicts: 1 });
    },
    noteDelivered: async (count) => {
      calls.push(`note:${count}`);
    },
    heartbeat: async (userId) => {
      calls.push(`heartbeat:${userId}`);
    },
  };
  return { deps: { ...base, ...patch }, reports, calls };
}

describe("runBackgroundSync", () => {
  it("без моста приложения ничего не делает", async () => {
    const { deps: d, calls } = deps({ bridge: null });
    assert.equal(await runBackgroundSync(d), null);
    assert.deepEqual(calls, []);
  });

  it("отправляет очередь владельца данных и сообщает итог приложению", async () => {
    const { deps: d, reports, calls } = deps();
    const report = await runBackgroundSync(d);
    assert.deepEqual(report, { sent: 3, pending: 1, stuck: 2 });
    assert.deepEqual(calls, ["flush:u1", "note:3", "heartbeat:u1"]);
    assert.deepEqual(JSON.parse(reports[0]), { sent: 3, pending: 1, stuck: 2 });
  });

  it("нет данных для работы без связи — отправлять нечего, очередь пуста", async () => {
    const { deps: d, reports, calls } = deps({ readPack: async () => null });
    assert.deepEqual(await runBackgroundSync(d), { sent: 0, pending: 0, stuck: 0 });
    assert.deepEqual(calls, []);
    assert.equal(reports.length, 1);
  });

  it("сбой отправки — остаток неизвестен, приложение повторит", async () => {
    const { deps: d, reports } = deps({
      flush: async () => {
        throw new Error("network down");
      },
    });
    const report = await runBackgroundSync(d);
    assert.equal(report?.pending, -1);
    assert.equal(report?.error, "network down");
    assert.equal(JSON.parse(reports[0]).pending, -1);
  });

  it("сбой учёта или отметки устройства не мешает итогу", async () => {
    const { deps: d } = deps({
      noteDelivered: async () => {
        throw new Error("idb");
      },
      heartbeat: async () => {
        throw new Error("offline");
      },
    });
    assert.deepEqual(await runBackgroundSync(d), { sent: 3, pending: 1, stuck: 2 });
  });
});

describe("backgroundSyncBridge", () => {
  it("находит мост только с методом report", () => {
    const report = () => undefined;
    assert.ok(backgroundSyncBridge({ WeSetupBackgroundSync: { report } }));
    assert.equal(backgroundSyncBridge({ WeSetupBackgroundSync: {} }), null);
    assert.equal(backgroundSyncBridge({}), null);
    assert.equal(backgroundSyncBridge(undefined), null);
  });
});
