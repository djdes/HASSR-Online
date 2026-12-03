import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForPlannerPreparation } from "./planner-preparation";
import type { GglPlannedSlotDto } from "./types";

const pending = { status: "planned", donorSiteId: null, targetUrl: "/journals-info", anchor: "wesetup", donorMetricsJson: null } as unknown as GglPlannedSlotDto;
const ready = { ...pending, status: "pending_approval", donorSiteId: 1, donorMetricsJson: { siteFit: {
  version: 1, targetUrl: pending.targetUrl, checkedAt: Date.now(), level: "topic", score: 90,
  publications: [{ title: "A", url: "https://example.org/a" }, { title: "B", url: "https://example.org/b" }],
} } };

test("pending dispatcher result is resumed until the donor is ready", async () => {
  let reloads = 0;
  let refreshed = 0;
  const result = await waitForPlannerPreparation(pending, {
    signal: new AbortController().signal, pause: async () => {},
    refresh: () => { refreshed++; }, reload: async () => ++reloads === 1 ? pending : ready,
  });
  assert.equal(result, ready);
  assert.equal(reloads, 2);
  assert.equal(refreshed, 2);
});

test("polling is bounded and abort prevents another preparation request", async () => {
  let now = 0;
  let reloads = 0;
  const result = await waitForPlannerPreparation(pending, {
    signal: new AbortController().signal, now: () => now,
    pause: async () => { now += 240_000; }, refresh: () => {},
    reload: async () => { reloads++; return ready; },
  });
  assert.equal(result, pending);
  assert.equal(reloads, 0);
  const controller = new AbortController();
  await waitForPlannerPreparation(pending, {
    signal: controller.signal, pause: async () => { controller.abort(); }, refresh: () => {},
    reload: async () => { assert.fail("no request after unmount"); },
  });
});

test("terminal slots stop polling and server errors propagate", async () => {
  const options = { signal: new AbortController().signal, pause: async () => {}, refresh: () => {}, reload: async () => { throw Error("dispatcher failed"); } };
  assert.equal(await waitForPlannerPreparation(ready, options), ready);
  const skipped = { ...pending, status: "skipped" };
  assert.equal(await waitForPlannerPreparation(skipped, options), skipped);
  await assert.rejects(waitForPlannerPreparation(pending, options), /dispatcher failed/);
});

test("stops polling immediately and reports status on failed or no_donors phase", async () => {
  const seenStatuses: Array<string | null> = [];
  let reloads = 0;
  const result = await waitForPlannerPreparation(pending, {
    signal: new AbortController().signal,
    pause: async () => {},
    refresh: () => {},
    onStatus: (status) => {
      seenStatuses.push(status?.phase ?? null);
    },
    reload: async () => {
      reloads++;
      if (reloads === 1) {
        return {
          slot: pending,
          preparationStatus: {
            phase: "waiting_dispatcher",
            message: "ИИ-диспетчер проверяет 2 площадок (a.ru, b.ru)",
            candidateDomains: ["a.ru", "b.ru"],
          },
        };
      }
      return {
        slot: pending,
        preparationStatus: {
          phase: "failed",
          message: "ИИ-диспетчер недоступен",
        },
      };
    },
  });
  assert.equal(result, pending);
  assert.equal(reloads, 2);
  assert.deepEqual(seenStatuses, ["waiting_dispatcher", "failed"]);

  let initialReloads = 0;
  const noDonorsResult = await waitForPlannerPreparation(pending, {
    signal: new AbortController().signal,
    initialStatus: { phase: "no_donors", message: "Нет подходящих доноров" },
    pause: async () => {},
    refresh: () => {},
    reload: async () => {
      initialReloads++;
      return pending;
    },
  });
  assert.equal(noDonorsResult, pending);
  assert.equal(initialReloads, 0);
});
