# Evidence — Mercury waybills straight into the acceptance journals

**Verified code.** Branch head `ebf8ed15d`. It contains:

- the feature commit `6b33749d3`;
- its merge with `origin/master` `91a785c4a` (#423), with no conflicts. The `ru`/`en`/`uz` catalogs
  merged on their own, and `npm run i18n:types` reproduces `message-contract.d.ts` byte for byte;
- the P2 fix from CI's full test run.

Master has not moved since. Tree hashes: `src` `0f52788b9c2e`, `scripts` `b7c78aafcd10`, `docs`
`f3a653c6d4f4`. Every check below was run again on this code.

**Verification found two defects (`problems.md`).**

- **P1, fresh verification.** In the raw-material journal, a rejection with no reason was accepted,
  because the VSD documents in «Примечание» counted as the reason. It was reproduced first
  (`raw/e2e-red-raw-reason.log`) and fixed with one rule in `journal-load.ts`.
- **P2, CI's full suite.** Two guard tests failed:
  - the new journal route left the document's point check to a helper instead of calling
    `canSeeDocumentPoint(` itself;
  - the list of places that create batches still named `process-incoming.ts`.

  Behaviour was right in both cases: a journal of another point already answered 404. Both now follow
  the repo convention.

All acceptance criteria are PASS.

## Checks on the verified code

| Check | Result | Artifact |
|---|---|---|
| `npm run typecheck` | exit 0 | `raw/typecheck.log` |
| `npm run test:gate` | `mode=changed`, 76 files, 349 pass, 0 fail | `raw/test-gate-fix.log` (before P2: `raw/test-gate.log`, `raw/ci-plan.log`) |
| Tests that read changed files by path (the gate cannot select them): `document-point-access`, `point-records`, `acceptance-sources`, `office-journals` and every test naming `api/mercury`, `journal-documents` or `journal-load` | 38/38 and 387/387 (34 files) | `problems.md` P2 |
| CI full suite on `e40e68d8a` (before P2) | shards 1 and 3 green; 2/4 and 4/4: one failure each, both fixed in P2 | PR #424 checks |
| ESLint, 25 changed code files | 0 errors; 6 warnings (see note) | `raw/eslint.log`, `raw/eslint-fix.log` |
| Design and i18n tests: `borderless`, `one-accent`, `neutral-palette`, `src/i18n/*.test.ts` | 120/120 | `raw/style-i18n.log` |
| Mercury unit tests: `journal-load`, `xml/parse`, `acceptance-sources` | 33/33 | `raw/unit-mercury.log` |
| DB scenarios (`scripts/e2e/run-all.sh`): `mercury-journal-load-check` 34, `new-features-check` 17, `product-batch-check` 10 | 61/61 | `raw/e2e-run-all.log` |
| Browser, mock Mercury: both journals, light and dark, phone, «Входящие ВСД» | 78/78 | `raw/browser-check.log`, `raw/shots/01…15` |
| HTTP under real sessions: rights, tariff and point refusals | 15/15; mutant without the route's point check: 2 fail | `raw/api-refusals.log`, `raw/api-refusals-mutant-no-point-check.log` |

ESLint warnings: 3 are «file ignored» for e2e and smoke scripts, which the repo config does not lint.
The other 3 are the unused `CalendarDays`, `POSITION_OPTIONS` and `pageTitle` in
`acceptance-document-client.tsx`; all three are on master too.

How to rerun the browser and API checks:

- Use the local smoke database and the dev server on port 3005, with the environment as in
  `scripts/e2e/env.ts`.
- `SMOKE_DATA="$(npx tsx raw/browser-fixture.ts | tail -1)" node raw/browser-check.cjs <dir>`.
- The same pattern with `raw/api-fixture.ts` and `raw/api-refusals.cjs`.

## Acceptance criteria

- **AC1 Visibility — PASS.**
  - `src/lib/acceptance-sources.test.ts` («AC1: …» cases) covers:
    - the loader in both journals for anyone who writes;
    - «не подключено» only for management;
    - `canWithdraw` only for management and not in «Только читать»;
    - nothing without write access or without the tariff;
    - «Из iiko» unchanged.
  - Live checks:
    - read-only and control-group users open the journal and see neither the strip nor «Из Меркурия»
      (`raw/api-refusals.log`);
    - the cook gets the loader without the quench checkbox (`raw/browser-check.log`, shots 10–12).
- **AC2 List — PASS.**
  - `GET /api/journal-documents/[id]/mercury` lists the point's VSDs and shared ones that are not yet in
    a journal, grouped into waybills, together with `lastSyncAt` and `lastSyncError`.
  - Unit tests: `waybillNumber`, `groupIntoWaybills`, `isLoadableIntoDocument`.
  - `xml/parse.test.ts`: the VetIS `issueNumber` is read; before the fix the number was lost.
  - DB: «список: ВСД точки и общие, без чужой точки, погашенных и неактуальных».
  - Browser: three waybills grouped by supplier and number; the number, quench deadline, demo note and
    exchange time are shown (shots 01 and 04).
- **AC3 Writing — PASS.**
  - DB, raw journal: rows in its columns, reference lists extended, VSD linked (`journalDocumentId`,
    `journalRowId`), a shared VSD becomes the point's.
  - DB, batches: created and linked to the row (`batchId`/`batchCode`) and to the VSD.
  - DB, product journal: its 11 columns.
  - Unit: `journalRowFromVsd` for both journals.
- **AC4 No duplicates — PASS.**
  - DB:
    - a repeat gives `already_loaded` and writes nothing;
    - the same VSD twice in one request is refused;
    - a parallel load of one VSD into two journals and a request (raw, raw, product) gives exactly one
      row and one batch;
    - «Оформить приёмку» for a VSD that already has a row gives «уже внесён» and no second row.
  - HTTP: a repeat gives 409 `already_loaded`.
- **AC5 Rights — PASS.**
  - DB:
    - the cook (writer) loads;
    - without the checkbox: `acknowledged` and no command;
    - another point's VSD: `not_found`; another organization: `not_found`;
    - a closed document and a non-acceptance journal are refused;
    - a rejection without a reason gives `reason_required` in the product journal and in the raw
      journal, including the row-dialog shape (P1).
  - HTTP:
    - a cook of point A gets 404 on point B's journal for list, load and «Обновить», and 200 on their
      own. Afterwards a manager of all points still sees point B's VSD in the list, so nothing was
      written.
    - The route checks the point itself (P2). Removing that check makes these checks fail
      (`raw/api-refusals-mutant-no-point-check.log`).
    - no write access (waiter), read-only and control group get 403 on list, load and «Обновить»;
    - the «Стандарт» tariff without Mercury gets 402;
    - `withdraw: true` from the cook quenches nothing (`queued: 0`, `withdrawn: false`);
    - a malformed body gets 400.
- **AC6 Quenching — PASS.**
  - DB, from the loader: management with the checkbox → VSD `processing`, one
    `processIncomingConsignment` per VSD. The payload carries the decision, transport, packaging,
    documents, temperature, reason, uuid, enterprise and initiator taken from the row.
  - DB, «Погасить в Меркурии»: queues the command from the journal row; a second press is refused; with
    the row gone the answer is 409 and the VSD is `new` again.
  - Unit: `rowToConsignmentCheck`.
  - Browser: «В журнале, ждёт гашения» → «Погасить в Меркурии» → «Гашение отправляется», and the
    button disappears (shots 13–15). «В журнале» leads to the raw or product journal as appropriate.
- **AC7 «Обновить» — PASS.**
  - DB:
    - two refreshes in a row leave one open read;
    - mock: done, `lastSyncAt` set, new VSDs of the point;
    - commands untouched;
    - live mode without a key: `lastSyncError` contains `MERCURY_API_KEY`; the next successful read
      clears it;
    - integration disabled: refused.
  - Browser: new waybills arrive and «Обновлено …» is shown (shot 09).
- **AC8 Row dialog — PASS.**
  - Browser: «Заполнить из Меркурия» fills product, supplier and documents and shows the VSD link; the
    row is saved and appears in the table (shots 07–08).
  - DB: the person's row is kept; the id, batch and VSD link come from the server.
  - Unit: `vsdFormFill`, `attachVsdToRow`.
  - Editing an existing row uses the old path; the loader is offered only for a new row.
- **AC9 UI — PASS.**
  - 78 browser checks:
    - both journals, light and dark, desktop and phone;
    - whole waybill or single items (`aria-checked="mixed"`);
    - check step with defaults; a reason required for a rejection;
    - quench checkbox only for management;
    - rows appear in the table without a reload;
    - no horizontal scroll and no page errors on any screen.
  - `borderless`, `one-accent` and `neutral-palette` pass.
- **AC10 Texts and docs — PASS.**
  - All new texts are in `ru`/`en`/`uz`; `npm run i18n:types` was run, and the contract reproduces.
  - The «AC10» case in `acceptance-sources.test.ts`; i18n tests 120/120.
  - `docs/MERCURY.md`: section «Загрузка накладных в журнал приёмки (04.12.2026)», covering who loads,
    who quenches, the window, writing, «Обновить», `issueNumber`, no key in production, and the
    checks. The 21.11 bullet and «Что ещё не сделано» were updated.
- **AC11 Checks — PASS.** All green (table above):
  - typecheck;
  - the targeted gate;
  - the tests that read changed files by path;
  - ESLint (0 errors);
  - the design tests.

  CI's full suite found the two guard failures fixed in P2; it runs again on this head.

## Delivery notes

- **Fresh master merged again before the merge into master.** `origin/master` gained `e8d08e2e3`
  (#425, GoGetLinks SEO only; no file overlaps this task) and was merged in as `f0d727fb3` with no
  conflicts. After that merge:
  - typecheck passes;
  - the targeted gate passes, 76 files, 349/349 (`raw/test-gate-merge-e8d08e2e3.log`);
  - #425's test and the two point guard tests pass, 23/23.
  
  On `2108e1f9d` CI was all green, including the full 4-shard suite.

- **No schema change, no new environment variables.**
- **New routes** (each checks the journal's point itself, P2):
  - `GET`/`POST /api/journal-documents/[id]/mercury`;
  - `POST /api/mercury/refresh`;
  - `POST /api/mercury/documents/[id]/withdraw`.
- **Real VSDs in production need the platform's `MERCURY_API_KEY`** (owner's step). Without it,
  «Обновить» and polling write «Не задан MERCURY_API_KEY…» to `lastSyncError`, and the loader shows it.
- **Known limits are listed in `problems.md`:**
  - refresh and the minute cron can rarely race on one read;
  - pre-existing dev and `/mercury` items.
- **Out of scope (spec):** automatic quenching without a person, partial acceptance in the loader.
