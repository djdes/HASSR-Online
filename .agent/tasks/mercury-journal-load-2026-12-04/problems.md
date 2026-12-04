# Verification findings and fixes

## P1. Raw-material journal: a rejection with no reason was accepted (AC5) — fixed

**Found by:** the fresh verification pass (re-reading `rowToConsignmentCheck` against AC5 «отказ без
причины → 400»). The DB scenario covered the no-reason refusal only in the product journal.

**Cause.** The reason for a rejection was taken as `correctiveActions || note`. In the raw-material
journal (`incoming_raw_materials_control`) the loader writes the VSD documents and the batch into
«Примечание» (`ВСД № … (Меркурий); ТТН № …; 11 kg, партия П-4`), and «Заполнить из Меркурия» does the
same in the row dialog. So `note` was never empty there. A rejection with an empty reason passed the
server check, and the quench command went to Mercury with the document list as the
`discrepancyReason`. `createAcceptanceRow` also copies `note` into `correctiveActions` when the key is
missing, so a row without that key passed the same way.

**Reproduced first (RED):**

- Two new unit cases in `src/lib/mercury/journal-load.test.ts` failed. Actual reason:
  `'ВСД № 2600000001 (Меркурий); ТТН №260908-1; 24 кг, партия 007, изгот. 06.09.2026'`.
- A new DB case in `scripts/e2e/mercury-journal-load-check.ts` failed: the raw journal loaded the VSD
  (`"ok"`), and it went to `processing` with a REJECT command queued. Log:
  `raw/e2e-red-raw-reason.log`.

**Fix (smallest diff).** One rule in `src/lib/mercury/journal-load.ts` (`writtenReason`): the reason
is the person's own words. Take «Корректирующие действия», or the note if empty. Strip the VSD's
documents and batch text (`buildAccompanyingDocs`, `buildBatchInfo` — the same strings the loader
and the row dialog insert). `rowToConsignmentCheck(row, vsd)` now takes the VSD. Both server paths pass
it:

- the loading path in `loadVetDocumentsIntoJournal`;
- «Погасить в Меркурии» in `withdrawJournalVetDocument` (it now also selects the VSD record fields).

The UI needed no change: the loader already demanded a reason, and the row dialog shows the server's
«Укажите причину отказа…».

**Re-verified (GREEN):**

- unit `journal-load.test.ts` 22/22 (with `parse.test.ts` and `acceptance-sources.test.ts`: 33/33, `raw/unit-mercury.log`);
- DB scenario 34/34 with the new case;
- browser check 78/78;
- typecheck, targeted gate, eslint and style/i18n are green again (see `evidence.md`).

## P2. CI's full suite: two repo-wide guard tests failed (AC5, AC11) — fixed

**Found by:** CI on PR #424, shards `Cold sensor 2/4` and `4/4` (full suite, `TEST_FULL=1`):
`pass=2125, fail=1` and `pass=2013, fail=1`. The targeted gate did not run these two tests. Both
read source files by path instead of importing the changed modules, so `test-changed.mjs` (changed
tests, co-located tests, 1-hop reverse imports) cannot select them.

1. **`src/lib/point-records.test.ts`**, test «маршруты партий и CAPA проверяют точку записи».
   - **Cause.** Its list of places that create a batch named `src/lib/mercury/process-incoming.ts`.
     The batch for a VSD acceptance is now created in `loadVetDocumentsIntoJournal`
     (`journal-load.server.ts`, with `buildingId: doc.buildingId`), which «Оформить приёмку» also
     uses. So the guard found no creation in the old file.
   - **Fix.** The list names `journal-load.server.ts`. The guard still checks that the creation sets
     the point.
2. **`src/lib/document-point-access.test.ts`**, test «каждый маршрут документа по id проверяет точку
   документа».
   - **Rule.** Every route under `api/journal-documents/[id]` must call `canSeeDocumentPoint(` itself.
   - **Cause.** The new `mercury/route.ts` left that call to the helper `journalMercuryAccess`. The
     behaviour was right: the helper did check, and a person of another point got 404. But this
     broke the repo convention that `ukep-access.server.ts` documents.
   - **Fix.** The same three steps as the ukep routes:
     1. `findJournalMercuryDocument` — 404;
     2. `canSeeDocumentPoint(…)` in the route — 404;
     3. `journalMercuryAccess` — closed organization, rights (403), tariff (402).
   - «Обновить» (`/api/mercury/refresh`) does the same, although it is outside the guarded folder.

**Order of answers.**
- **Before:** a closed organization was checked before the journal lookup.
- **Now:** it is checked after the journal and its point, as in the ukep routes. So a missing journal,
  or one of another point, gives 404 even in a closed organization.
- Every other answer is unchanged.

**Re-verified:**

- the two guard tests plus `acceptance-sources` and `office-journals`, which also read these files:
  38/38;
- every test file that names `api/mercury`, `journal-documents` or `journal-load` (34 files):
  387/387;
- HTTP under real sessions (`raw/api-refusals.log`): 15/15, three of them new:
  - a cook of point A gets 200 on the own point's journal;
  - the same cook gets 404 on point B's journal for the list, the load and «Обновить»;
  - a manager of all points still sees point B's VSD in the list, so nothing was written;
- mutation check (`raw/api-refusals-mutant-no-point-check.log`):
  - with the route's point check removed, the cook of point A got 200 on all three requests and
    loaded point B's VSD;
  - 2 checks failed;
  - the code was restored and rerun (15/15 above);
- browser 78/78 rerun against these routes; typecheck exit 0; targeted gate 76 files, 349/349
  (`raw/test-gate-fix.log`); ESLint clean on the four changed files (`raw/eslint-fix.log`).

**Lesson.** Before a push, also run the tests that read changed files by path
(`grep -rl '<path>' src --include=*.test.ts`), because the targeted gate cannot see them.

## Reviewed and left as is (not defects of this task)

- **«Обновить» vs the minute outbox cron.** The refresh drains this integration's reads without the
  cron's advisory lock. That lock is session-level and taken through the connection pool, so tying the
  refresh to it could block refresh altogether.
  - If both receive the same answer at the same instant, the second insert of a new VSD can hit the
    `(organizationId, uuid)` unique key: one refresh then answers «Не удалось спросить Меркурий», while
    the cron writes the page.
  - A duplicate submit of a read only orphans one read application in VetIS.
  - Commands (quenching) never run here (`readsOnly`), so no double quench is possible.
- **Pre-existing, seen during the browser check (also on master):**
  - React dev warning «Encountered a script tag» on `router.refresh()` (theme bootstrap in the
    layout);
  - the native time input shows 12-hour format in headless Chromium;
  - the «Ждут гашения» tab on `/mercury` does not include `process_failed`.
