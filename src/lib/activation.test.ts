import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  ACTIVATION_STEPS,
  activationDay,
  activationRunDue,
  activationTaskKey,
  activationTaskNote,
  activationView,
  isSeededStaffEmail,
} from "./activation";

const DAY = 24 * 60 * 60 * 1000;
const created = new Date("2026-12-01T09:00:00.000Z");
const at = (days: number) => new Date(created.getTime() + days * DAY + 60_000);
const none = { createdAt: created, signedIn: false, telegram: false, firstRecord: false, staff: false };

test("activation: day counts from creation, steps get stuck on day 3 (sign-in) and day 7 (record)", () => {
  assert.equal(activationDay(created, at(0)), 0);
  assert.equal(activationDay(created, at(5)), 5);
  assert.deepEqual(activationView(none, at(2)).stuck, []);
  assert.deepEqual(activationView(none, at(3)).stuck, ["signedIn"]);
  assert.deepEqual(activationView(none, at(7)).stuck, ["signedIn", "firstRecord"]);
  const working = activationView({ ...none, signedIn: true, firstRecord: true, telegram: true }, at(10));
  assert.deepEqual(working.stuck, []);
  assert.equal(working.completed, 3);
  assert.equal(ACTIVATION_STEPS.length, 4);
});

test("activation: one task key per organization and step; the note names the step and the count", () => {
  assert.equal(activationTaskKey("org1", "signedIn"), "activation:org1:signedIn");
  assert.notEqual(activationTaskKey("org1", "signedIn"), activationTaskKey("org1", "firstRecord"));
  const note = activationTaskNote("firstRecord", { completed: 1, createdAt: created });
  assert.match(note, /01\.12\.2026/);
  assert.match(note, /7-й день/);
  assert.match(note, /1 из 4/);
});

test("activation: the cron runs it hourly in Moscow working hours only", () => {
  assert.equal(activationRunDue(new Date("2026-12-11T07:02:00.000Z")), true, "10:02 MSK");
  assert.equal(activationRunDue(new Date("2026-12-11T07:07:00.000Z")), false, "10:07 MSK — not the first 5 minutes");
  assert.equal(activationRunDue(new Date("2026-12-11T03:01:00.000Z")), false, "06:01 MSK — night");
  assert.equal(activationRunDue(new Date("2026-12-11T16:59:00.000Z")), false, "19:59 MSK — not the first 5 minutes");
  assert.equal(activationRunDue(new Date("2026-12-11T16:00:00.000Z")), true, "19:00 MSK");
  assert.equal(activationRunDue(new Date("2026-12-11T17:00:00.000Z")), false, "20:00 MSK");
});

test("activation: sample people of the demo and of «Сотрудники-примеры» are not the client's staff", () => {
  assert.equal(isSeededStaffEmail("demo-abcdefgh-79990001122@wesetup.local"), true);
  assert.equal(isSeededStaffEmail("staff-abcdefgh-79990001122@wesetup.local"), true);
  assert.equal(isSeededStaffEmail("79990001122@cmf123.staff.local"), false, "a real employee without email");
  assert.equal(isSeededStaffEmail("staff-x1y2@cmf123.local.haccp"), false);
  assert.equal(isSeededStaffEmail("cook@example.com"), false);
  assert.equal(isSeededStaffEmail(null), false);
});

test("activation: the CRM cron calls it and the task kind exists", () => {
  const cron = readFileSync(new URL("../app/api/cron/crm/route.ts", import.meta.url), "utf8");
  assert.match(cron, /activationRunDue\(new Date\(\)\)/);
  assert.match(cron, /runActivationTasks\(\)/);
  const tasks = readFileSync(new URL("./crm/tasks.server.ts", import.meta.url), "utf8");
  assert.match(tasks, /"activation"/);
  assert.match(tasks, /activation: "Первые 14 дней"/);
});

test("activation: blank rows a document creates itself are not a first record; the presentation cabinet is not a client", () => {
  const source = readFileSync(new URL("./activation.server.ts", import.meta.url), "utf8");
  assert.match(source, /\(e\."data" -> '_autoSeeded'\) IS NULL/);
  assert.match(source, /e\."data" <> '\{\}'::jsonb/);
  assert.match(source, /notIn: \[\.\.\.PRESENTATION_OWNER_EMAILS\]/);
});
