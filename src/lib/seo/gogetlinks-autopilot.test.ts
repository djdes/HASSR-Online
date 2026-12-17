import assert from "node:assert/strict";
import test from "node:test";
import {
  parseGglAutopilotConfig,
  planGglAutopilot,
  type GglAutopilotConfig,
  type GglAutopilotSlotState,
} from "@/lib/seo/gogetlinks-autopilot";
import type { SlotPreflight } from "@/lib/seo/gogetlinks-preflight";

const now = new Date("2026-12-17T09:00:00Z"); // 12:00 MSK
const config: GglAutopilotConfig = {
  ...parseGglAutopilotConfig(null),
  enabled: true, monthlyBudgetRub: 5000, maxPriceRub: 2000, maxPerDay: 2, delayHours: 2,
};
const ready = (priceRub: number): SlotPreflight => ({ ready: true, priceRub, checks: [] });
const broken: SlotPreflight = { ready: false, priceRub: 1000, checks: [{ key: "balance", ok: false, label: "На балансе GGL 0 ₽" }] };

function plan(over: Partial<Parameters<typeof planGglAutopilot>[0]> = {}) {
  return planGglAutopilot({ config, now, candidates: [], states: {}, cancelled: new Set(), monthSpentRub: 0, boughtToday: 0, ...over });
}

test("disabled or limitless autopilot does nothing", () => {
  const candidates = [{ slotId: "a", scheduledDate: "2026-12-17", preflight: ready(1000) }];
  assert.deepEqual(plan({ config: { ...config, enabled: false }, candidates }), []);
  assert.deepEqual(plan({ config: { ...config, monthlyBudgetRub: 0 }, candidates }), []);
});

test("schedules only today's ready slots within price and month budget, never buys immediately", () => {
  const actions = plan({
    monthSpentRub: 3000,
    candidates: [
      { slotId: "a", scheduledDate: "2026-12-16", preflight: ready(1500) },
      { slotId: "b", scheduledDate: "2026-12-17", preflight: ready(1000) }, // over budget after a
      { slotId: "c", scheduledDate: "2026-12-17", preflight: ready(2500) }, // over price cap
      { slotId: "d", scheduledDate: "2026-12-18", preflight: ready(100) }, // future
      { slotId: "e", scheduledDate: "2026-12-17", preflight: broken },
    ],
  });
  assert.deepEqual(actions.map((a) => `${a.kind}:${a.slotId}`), ["schedule:a"]);
  assert.equal(actions[0]?.kind === "schedule" && actions[0].buyAfter, "2026-12-17T11:00:00.000Z");
});

test("buys after the delay, one per pass, skips cancelled and broken ones", () => {
  const st = (buyAfter: string): GglAutopilotSlotState => ({ status: "scheduled", announcedAt: "2026-12-17T07:00:00Z", buyAfter, priceRub: 1000 });
  const actions = plan({
    candidates: [
      { slotId: "a", scheduledDate: "2026-12-17", preflight: ready(1000) },
      { slotId: "b", scheduledDate: "2026-12-17", preflight: ready(1000) },
      { slotId: "c", scheduledDate: "2026-12-17", preflight: ready(1000) },
      { slotId: "d", scheduledDate: "2026-12-17", preflight: broken },
    ],
    states: { a: st("2026-12-17T08:00:00Z"), b: st("2026-12-17T08:30:00Z"), c: st("2026-12-17T08:00:00Z"), d: st("2026-12-17T08:00:00Z"), gone: st("2026-12-17T08:00:00Z") },
    cancelled: new Set(["c"]),
  });
  assert.deepEqual(actions.map((a) => `${a.kind}:${a.slotId}`), ["buy:a", "skip:d", "skip:gone"]);
});

test("respects the daily cap and waits for the delay", () => {
  const st: GglAutopilotSlotState = { status: "scheduled", announcedAt: "x", buyAfter: "2026-12-17T08:00:00Z", priceRub: 1000 };
  const candidates = [{ slotId: "a", scheduledDate: "2026-12-17", preflight: ready(1000) }];
  assert.deepEqual(plan({ candidates, states: { a: st }, boughtToday: 2 }), []);
  assert.deepEqual(plan({ candidates, states: { a: { ...st, buyAfter: "2026-12-17T10:00:00Z" } } }), []);
});
