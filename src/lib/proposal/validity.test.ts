import assert from "node:assert/strict";
import test from "node:test";

import { proposalDateLabel } from "./content";
import { VALID_UNTIL_MAX_DAYS, isValidUntilDate, mskToday, validUntilBounds, validUntilError, validUntilLine } from "./validity";

// 21:30 UTC 4 December = 00:30 MSK 5 December: «today» is already the 5th in Moscow.
const NOW = new Date("2026-12-04T21:30:00Z");
const NBSP = " ";

test("today is counted in Moscow time", () => {
  assert.equal(mskToday(NOW), "2026-12-05");
  assert.equal(mskToday(new Date("2026-12-04T20:59:00Z")), "2026-12-04");
});

test("validity date: from today to a year ahead, real calendar dates only", () => {
  assert.equal(VALID_UNTIL_MAX_DAYS, 366);
  assert.equal(validUntilError("2026-12-04", NOW), "past");
  assert.equal(validUntilError("2026-12-05", NOW), null);
  assert.equal(validUntilError("2027-12-06", NOW), null);
  assert.equal(validUntilError("2027-12-07", NOW), "far");
  assert.equal(validUntilError("2026-02-30", NOW), "format");
  assert.equal(validUntilError("31.12.2026", NOW), "format");
  assert.equal(validUntilError("", NOW), "format");
  assert.equal(isValidUntilDate("2026-12-31"), true);
  for (const bad of ["2026-02-30", "2026-13-01", "31.12.2026", "", 20261231, null]) assert.equal(isValidUntilDate(bad), false, String(bad));
});

test("validity line: «Цены действуют до 31 декабря 2026 г.» — the same date words as the KP date", () => {
  assert.equal(validUntilLine("2026-12-31"), `Цены действуют до 31${NBSP}декабря 2026${NBSP}г.`);
  assert.equal(validUntilLine("2027-01-01"), `Цены действуют до 1${NBSP}января 2027${NBSP}г.`);
  for (const iso of ["2026-12-31", "2027-01-01", "2027-05-09"]) {
    assert.equal(validUntilLine(iso), `Цены действуют до ${proposalDateLabel(new Date(`${iso}T09:00:00Z`))}${NBSP}г.`);
  }
});

test("date field bounds: from today in Moscow to 366 days ahead — the same range the server accepts", () => {
  const bounds = validUntilBounds(NOW);
  assert.deepEqual(bounds, { min: "2026-12-05", max: "2027-12-06" });
  assert.equal(validUntilError(bounds.min, NOW), null);
  assert.equal(validUntilError(bounds.max, NOW), null);
  assert.equal(validUntilError("2026-12-04", NOW), "past");
  assert.equal(validUntilError("2027-12-07", NOW), "far");
});
