import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// AC2: a document or entry of a journal the person cannot read answers
// «not found», like a foreign document — not only the journal list hides it.
function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

const DOC = "src/app/(dashboard)/journals/[code]/documents/[docId]";

test("document page: no read access to the journal → notFound()", () => {
  const src = source(`${DOC}/page.tsx`);
  assert.match(
    src,
    /!\(await canSeeDocumentPoint\(session, document\.buildingId\)\) \|\|\s*\/\/[^\n]*\n\s*!\(await hasJournalAccess\(aclActorFromSession\(session\), document\.template\.code\)\)\s*\) \{\s*notFound\(\);/,
  );
});

test("document layout: no crumbs for a journal the person cannot read", () => {
  const src = source(`${DOC}/layout.tsx`);
  assert.match(
    src,
    /\(await hasJournalAccess\(aclActorFromSession\(session\), document\.template\.code\)\) &&/,
  );
});

test("entry page: no read access to the journal → notFound()", () => {
  const src = source("src/app/(dashboard)/journals/[code]/[entryId]/page.tsx");
  assert.match(
    src,
    /!\(await canSeeDocumentPoint\(session, journalEntryPointId\(entry\)\)\) \|\|\s*\/\/[^\n]*\n\s*!\(await hasJournalAccess\(aclActorFromSession\(session\), entry\.template\.code\)\)\s*\) \{\s*notFound\(\);/,
  );
});
