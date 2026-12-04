# Cleaning checklist visibility

## Root cause and changes

Room settings persist `{label, requirePhoto?}` steps. The cleaning journal server page and PDF renderer accepted strings only, discarding the configured office's three steps. Reopening its room editor through the journal therefore showed an empty scope and saving could erase the actual room scope. The legacy document normalizer also discarded object steps.

The page now sends parsed steps including photo overrides to the editor. Journal rows, print view, document normalization and PDF use a shared labels projection. No database migration or production data writes are needed. Recorded marks, document periods, responsible users, task completion and ACL code are untouched.

The cleaning form also ignored the organization's date supplied by QR and used UTC for daily scope selection. It now honors the supplied day and otherwise uses the organization's timezone. Regression coverage freezes 22:30 UTC / 01:30 Moscow and checks general-scope selection plus an explicit earlier/offline date.

## Evidence

- `raw/prod-before-summary.json`: production read-only diagnosis, saved steps=3, journal visible steps=0; HTTP 200. Organization identifiers and customer content are excluded from this public evidence file.
- `raw/reproduced-before.json`: baseline `3b77b6b4` normalization and server's string-only projection both discard all three structured steps.
- `raw/regression-final.log`: mixed/legacy step roundtrip and photo overrides, actual cleaning adapter with in-memory scoped DB, ru/en/uz task presentation and QR HTML, general/current selection, current fallback and timezone rollover, extracted PDF text. All three tests passed.
- `raw/gate-final.log`: fresh targeted suite, 46 files, 293 tests passed. The mandatory commit hook subsequently passed all 293 tests with `TEST_CONCURRENCY=4`.
- `raw/checks.json` and `raw/typecheck-verified.log`: complete TypeScript check on current code using Node 22 and 16 GiB compiler heap, exit 0. No checks or compiler diagnostics are suppressed beyond the repository's normal `skipLibCheck`.

## QR qualification

The current production journal QR for the exact office already returns three checkboxes and three readable step titles (HTTP 200). The reported first-item-only symptom was not reproduced against these saved data. The regression tests preserve the complete QR flow; preventing scope loss during journal editing removes another route to an empty employee checklist. No real employee completions or signatures were submitted during diagnosis.

## Acceptance status

- AC1 PASS: typed step transfer + label projection and PDF/normalizer regression tests.
- AC2 PASS: actual production QR response and current/general/fallback localized adapter regression tests. This is HTTP and code verification; no interactive phone/browser test is claimed.
- AC3 PASS: parsed editor objects retain explicit true/false photo flags through serialization. Code diff does not modify recorded marks or production data.
- AC4 PASS: current code passed full typecheck, fresh targeted gate, isolated regression checks and the mandatory commit hook. One prior PDF-worker timeout passed on isolated rerun and bounded hook concurrency; see problems.md.
- AC5 PENDING: PR/deployment and final production HTTP probes follow successful checks.

No overall completion claimed until the pending criteria pass.
