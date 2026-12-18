import assert from "node:assert/strict";
import { test } from "node:test";
import { isAndroidRelease, newerAndroidRelease, reminderKey, reminderPending, UPDATE_REMINDER_MS } from "./android-update";

const latest = { version: "1.10.0", build: 10 };

test("APK updates compare numeric version and Android build, with a fallback for older clients", () => {
  assert.ok(newerAndroidRelease({ version: "1.9.9", build: 9 }, latest));
  assert.ok(newerAndroidRelease({ version: "1.9.9" }, latest));
  assert.ok(newerAndroidRelease({ version: "1.10", build: 9 }, latest));
  assert.equal(newerAndroidRelease({ version: "1.10" }, latest), false);
  assert.equal(newerAndroidRelease(latest, latest), false);
  assert.equal(newerAndroidRelease({ version: "1.11", build: 9 }, latest), false);
  assert.equal(newerAndroidRelease({ version: "1.9.9", build: 10 }, latest), false);
  assert.equal(newerAndroidRelease({ version: "1.9.9", build: 11 }, latest), false);
  for (const bad of [null, {}, { ...latest, version: "1.x" }, { ...latest, build: -1 }, { ...latest, build: "10" }]) {
    assert.equal(isAndroidRelease(bad), false);
  }
});

test("Later only defers this release and cannot hide future builds indefinitely", () => {
  assert.notEqual(reminderKey(latest), reminderKey({ ...latest, build: 11 }));
  const now = 1_800_000_000_000;
  assert.equal(UPDATE_REMINDER_MS, 86_400_000);
  assert.ok(reminderPending(now + UPDATE_REMINDER_MS, now));
  assert.ok(!reminderPending(now, now));
  assert.ok(!reminderPending(Number.NaN, now));
  assert.ok(!reminderPending(now + UPDATE_REMINDER_MS + 1, now));
});
