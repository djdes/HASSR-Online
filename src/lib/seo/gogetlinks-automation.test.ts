import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGglAutomationToggle,
  GGL_AUTOMATIONS,
  isGglAutomationOn,
  parseGglAutomationRuns,
  parseGglAutomationSettings,
} from "./gogetlinks-automation";

test("settings parse tolerates junk and drops unknown step ids", () => {
  assert.deepEqual(parseGglAutomationSettings(null).off, []);
  assert.equal(parseGglAutomationSettings("{not json").paused, false);
  const parsed = parseGglAutomationSettings(JSON.stringify({ paused: true, off: ["recheck", "nope", "recheck"] }));
  assert.equal(parsed.paused, true);
  assert.deepEqual(parsed.off, ["recheck"]);
});

test("pause overrides every step; toggles add and remove ids", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  let settings = parseGglAutomationSettings(null);
  assert.ok(GGL_AUTOMATIONS.every((a) => isGglAutomationOn(settings, a.id)));
  settings = applyGglAutomationToggle(settings, { id: "digest", on: false }, "Админ", now);
  assert.equal(isGglAutomationOn(settings, "digest"), false);
  assert.equal(isGglAutomationOn(settings, "prepare"), true);
  settings = applyGglAutomationToggle(settings, { paused: true }, "Админ", now);
  assert.equal(isGglAutomationOn(settings, "prepare"), false);
  settings = applyGglAutomationToggle(settings, { paused: false }, "Админ", now);
  settings = applyGglAutomationToggle(settings, { id: "digest", on: true }, "Админ", now);
  assert.ok(GGL_AUTOMATIONS.every((a) => isGglAutomationOn(settings, a.id)));
  assert.equal(settings.updatedByName, "Админ");
});

test("runs parse keeps only known steps", () => {
  const runs = parseGglAutomationRuns(JSON.stringify({
    lastPassAt: "2026-12-18T10:00:00Z",
    steps: { prepare: { at: "2026-12-18T10:00:00Z", ok: false, note: "x" }, bogus: { at: "x" } },
  }));
  assert.equal(runs.lastPassAt, "2026-12-18T10:00:00Z");
  assert.deepEqual(Object.keys(runs.steps), ["prepare"]);
  assert.equal(runs.steps.prepare?.ok, false);
});
