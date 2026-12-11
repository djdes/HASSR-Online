import assert from "node:assert/strict";
import test from "node:test";
import { lampEventTime, lampScheduleCommand, lampSessionAction, parseLampScheduleTime, validLampSchedule } from "./smartlife-policy";

test("schedule time parsing and validation keep the run inside one local day", () => {
  assert.equal(parseLampScheduleTime("07:30"), 450);
  assert.equal(parseLampScheduleTime("24:00"), null);
  assert.equal(parseLampScheduleTime("7:30"), null);
  assert.equal(validLampSchedule("07:00", 30), true);
  assert.equal(validLampSchedule("23:50", 30), false);
  assert.equal(validLampSchedule("07:00", 0), false);
  assert.equal(validLampSchedule("07:00", 241), false);
  assert.equal(validLampSchedule("07:00", 1.5), false);
});

test("schedule starts once per day and stops only right after its window", () => {
  const base = { scheduleOn: "07:00", scheduleMinutes: 30, lastScheduledDay: null, dayKey: "2026-12-11", plugState: "off" as const };
  assert.equal(lampScheduleCommand({ ...base, nowMinutes: 419 }), null);
  assert.equal(lampScheduleCommand({ ...base, nowMinutes: 420 }), "on");
  assert.equal(lampScheduleCommand({ ...base, nowMinutes: 449 }), "on");
  // Started today already (e.g. someone switched it off manually) — never re-start.
  assert.equal(lampScheduleCommand({ ...base, lastScheduledDay: "2026-12-11", nowMinutes: 430 }), null);
  assert.equal(lampScheduleCommand({ ...base, lastScheduledDay: "2026-12-11", plugState: "on", nowMinutes: 450 }), "off");
  assert.equal(lampScheduleCommand({ ...base, lastScheduledDay: "2026-12-11", plugState: "on", nowMinutes: 465 }), null);
  // Not started by the schedule today: a manual evening run is left alone.
  assert.equal(lampScheduleCommand({ ...base, plugState: "on", nowMinutes: 450 }), null);
  assert.equal(lampScheduleCommand({ ...base, plugState: "unavailable", nowMinutes: 420 }), null);
  assert.equal(lampScheduleCommand({ ...base, scheduleOn: null, nowMinutes: 420 }), null);
});

test("plug state drives run sessions", () => {
  assert.equal(lampSessionAction("on", false), "on");
  assert.equal(lampSessionAction("off", true), "off");
  assert.equal(lampSessionAction("on", true), null);
  assert.equal(lampSessionAction("off", false), null);
  assert.equal(lampSessionAction("unavailable", true), null);
});

test("event time prefers a plausible provider change time", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  assert.equal(lampEventTime("2026-12-11T09:59:00Z", now).toISOString(), "2026-12-11T09:59:00.000Z");
  assert.equal(lampEventTime("2026-12-11T10:05:00Z", now), now);
  assert.equal(lampEventTime("2026-12-10T10:00:00Z", now), now);
  assert.equal(lampEventTime("garbage", now), now);
});

test("a fresh WeSetup command is trusted over a lagging provider state", async () => {
  const { lampCommandPending, lampDisplayState } = await import("./smartlife-policy");
  const now = new Date("2026-12-11T14:26:00Z");
  const sent = { lastState: "on", lastStateAt: new Date("2026-12-11T14:25:44Z"), now };
  assert.equal(lampCommandPending({ ...sent, plugState: "off", plugTimestamp: "2026-12-11T14:22:21Z" }), true);
  assert.equal(lampDisplayState({ ...sent, plugState: "off", plugTimestamp: "2026-12-11T14:22:21Z" }), "on");
  // Provider reported after our command: it is the truth.
  assert.equal(lampCommandPending({ ...sent, plugState: "off", plugTimestamp: "2026-12-11T14:25:50Z" }), false);
  // Grace expired: the command evidently did not take effect.
  assert.equal(lampCommandPending({ ...sent, now: new Date("2026-12-11T14:28:00Z"), plugState: "off", plugTimestamp: "2026-12-11T14:22:21Z" }), false);
  assert.equal(lampCommandPending({ ...sent, plugState: "on", plugTimestamp: "2026-12-11T14:22:21Z" }), false);
});
