import { test } from "node:test";
import assert from "node:assert/strict";
import { mercuryPageAllowed } from "@/lib/mercury/page-access";

test("mercuryPageAllowed: management always opens «Меркурий»", () => {
  assert.equal(mercuryPageAllowed(true, []), true);
});

test("mercuryPageAllowed: a person who sees all journals opens it", () => {
  assert.equal(mercuryPageAllowed(false, null), true);
});

test("mercuryPageAllowed: reading an acceptance journal opens it", () => {
  assert.equal(mercuryPageAllowed(false, ["hygiene", "incoming_control"]), true);
  assert.equal(mercuryPageAllowed(false, ["incoming_raw_materials_control"]), true);
});

test("mercuryPageAllowed: no acceptance journal → no access", () => {
  assert.equal(mercuryPageAllowed(false, ["hygiene", "med_books"]), false);
  assert.equal(mercuryPageAllowed(false, []), false);
});

// The page itself is run with its imports replaced in journal-page-acl.test.ts.
