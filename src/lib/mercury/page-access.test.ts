import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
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

test("mercury page asks forbidden() when the helper says no", () => {
  const src = readFileSync(path.join(process.cwd(), "src/app/(dashboard)/mercury/page.tsx"), "utf8");
  assert.match(
    src,
    /!mercuryPageAllowed\(\s*hasFullWorkspaceAccess\(session\.user\),\s*await getAllowedJournalCodes\(aclActorFromSession\(session\)\)\s*\)[\s\S]{0,40}forbidden\(\)/,
  );
});
