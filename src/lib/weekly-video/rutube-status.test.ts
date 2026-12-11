import assert from "node:assert/strict";
import test from "node:test";

import { rutubeConnected } from "./rutube-status";

test("rutubeConnected: нет записи, мусор, loggedIn false -> false", () => {
  assert.equal(rutubeConnected(null), false);
  assert.equal(rutubeConnected(""), false);
  assert.equal(rutubeConnected("{oops"), false);
  assert.equal(rutubeConnected("null"), false);
  assert.equal(rutubeConnected('"true"'), false);
  assert.equal(rutubeConnected('{"loggedIn":false}'), false);
  assert.equal(rutubeConnected('{"loggedIn":"true"}'), false);
});

test("rutubeConnected: loggedIn true -> true", () => {
  assert.equal(rutubeConnected('{"loggedIn":true,"checkedAt":"2026-12-11T00:00:00Z"}'), true);
});
