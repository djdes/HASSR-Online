import assert from "node:assert/strict";
import test from "node:test";
import { metricQualityStatus, directQualityStatus, checkQualityStatus } from "./ad-quality-status";

test("spam and positive scores have opposite meanings, including engine boundaries", () => {
  assert.equal(metricQualityStatus(0, true), "good");
  assert.equal(metricQualityStatus(39, true), "good");
  assert.equal(metricQualityStatus(40, true), "warning");
  assert.equal(metricQualityStatus(69, true), "warning");
  assert.equal(metricQualityStatus(70, true), "bad");
  assert.equal(metricQualityStatus(100, true), "bad");
  assert.equal(metricQualityStatus(0), "bad");
  assert.equal(metricQualityStatus(59), "bad");
  assert.equal(metricQualityStatus(60), "warning");
  assert.equal(metricQualityStatus(79), "warning");
  assert.equal(metricQualityStatus(80), "good");
  assert.equal(metricQualityStatus(100), "good");
});

test("blocking errors stay red even with high scores; recommendations are amber", () => {
  assert.equal(directQualityStatus(false, 99), "bad");
  assert.equal(directQualityStatus(true, 75), "warning");
  assert.equal(directQualityStatus(true, 100), "good");
  assert.equal(checkQualityStatus(false, true), "bad");
  assert.equal(checkQualityStatus(false, false), "warning");
  assert.equal(checkQualityStatus(true, true), "good");
});
