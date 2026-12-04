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
