import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { NativeBridge } from "@/lib/native-bridge";

import { consumeNativeReport, hasOfflineAgent, pendingForNative, refreshNativeOfflineShell, reportNativeQueue } from "./native-agent";
import type { OfflineQueueItem } from "./types";

function bridgeWith(methods: Record<string, (arg?: unknown) => Promise<unknown>>, calls: Array<[string, unknown]> = []): NativeBridge {
  const plugin = Object.fromEntries(
    Object.entries(methods).map(([name, fn]) => [
      name,
      (arg?: unknown) => {
        calls.push([name, arg]);
        return fn(arg);
      },
    ])
  );
  return {
    platform: "android",
    plugin: (name) => (name === "OfflineAgent" ? (plugin as never) : null),
    async call<T>(pluginName: string, method: string, arg?: unknown) {
      if (pluginName !== "OfflineAgent") return undefined;
      const fn = (plugin as Record<string, (a?: unknown) => Promise<unknown>>)[method];
      return (fn ? await fn(arg) : undefined) as T;
    },
    on: async () => null,
  };
}

function item(id: string, ownerUserId: string, status: OfflineQueueItem["status"]): OfflineQueueItem {
  return { id, ownerUserId, status } as unknown as OfflineQueueItem;
}

describe("pendingForNative", () => {
  it("считает только ждущие записи владельца", () => {
    const queue = [item("a", "u1", "pending"), item("b", "u1", "rejected"), item("c", "u2", "pending"), item("d", "u1", "pending")];
    assert.equal(pendingForNative(queue, "u1"), 2);
    assert.equal(pendingForNative(queue, null), 0);
  });
});

describe("плагин OfflineAgent", () => {
  it("без приложения или без плагина — ничего не делает", async () => {
    assert.equal(hasOfflineAgent(null), false);
    await reportNativeQueue(3, null);
    await refreshNativeOfflineShell(null);
    assert.equal(await consumeNativeReport(null), null);
  });

  it("передаёт число записей целым и не отрицательным", async () => {
    const calls: Array<[string, unknown]> = [];
    const bridge = bridgeWith({ setQueue: async () => undefined }, calls);
    assert.equal(hasOfflineAgent(bridge), true);
    await reportNativeQueue(2.7, bridge);
    await reportNativeQueue(-4, bridge);
    assert.deepEqual(calls, [
      ["setQueue", { pending: 2 }],
      ["setQueue", { pending: 0 }],
    ]);
  });

  it("отчёт фоновой отправки — только если что-то ушло", async () => {
    let answer: unknown = { sent: 0 };
    const bridge = bridgeWith({ setQueue: async () => undefined, consumeReport: async () => answer });
    assert.equal(await consumeNativeReport(bridge), null);
    answer = { sent: 4, pending: 1, stuck: 0, at: 1700 };
    assert.deepEqual(await consumeNativeReport(bridge), { sent: 4, pending: 1, stuck: 0, at: 1700 });
  });

  it("ошибка плагина не роняет страницу", async () => {
    const bridge = bridgeWith({
      setQueue: async () => {
        throw new Error("boom");
      },
      refreshShell: async () => {
        throw new Error("boom");
      },
      consumeReport: async () => {
        throw new Error("boom");
      },
    });
    await reportNativeQueue(1, bridge);
    await refreshNativeOfflineShell(bridge);
    assert.equal(await consumeNativeReport(bridge), null);
  });
});
