# Evidence — own journals: filling on the sheet (release 2 of 4)

Task: `own-journals-inline-2026-12-08`. Spec: `spec.md` (frozen before implementation, AC1–AC8).
Code under test: branch `claude/stoic-johnson-3xk7d9` on top of `origin/master` `7a999e33b`.
Checked at: 2026-12-08T04:59Z.

## Commands rerun on the current code

| Check | Command | Result | Artifact |
|---|---|---|---|
| Types | `npm run typecheck` | no errors, exit 0 | `raw/typecheck.log` |
| Tests (gate) | `npm run test:gate` — full mode: `prisma/schema.prisma` is a core file | pass 8737, fail 0, exit 0 | `raw/test-gate.log` |
| Unit tests of the feature and its neighbours | `node --import tsx --test` over 8 files (inline entry logic, sheet rows, schedule and violation notice, journal model, design rules) | pass 91, fail 0 | `raw/unit-tests.log` |
| Lint | `npx eslint` over every changed and new `src` file | no errors, no warnings | — |
| Production build | `NODE_OPTIONS="--use-openssl-ca --max-old-space-size=6656" NEXT_DIST_DIR=.next-verify npm run build` | built, exit 0 | `raw/build.log` |
| Browser, production build | `node .agent/tasks/own-journals-inline-2026-12-08/raw/browser-pass.cjs` against `next start` on `.next-verify` and a local PostgreSQL with the demo company | 78 of 78 checks pass | — (the log was overwritten by the next run) |
| Browser, final run | the same script against `next dev`, with one more check (`rows.save-button-saves`: a record saved with the mouse) | 79 of 79 checks pass | `raw/browser-pass.json`, `raw/browser-pass.log`, screenshots `raw/*.png` |

About the build: with the session's default heap limit (8 GB) the build process was killed by the kernel three times on this 16 GB machine (it grows past 11.5 GB). With a 6.5 GB heap limit it finishes. Only the local Node option differs; `next.config.ts` and the build script are untouched.

About the two browser runs: the production build was checked with 78 checks, all saved with Enter. Then a check for the button «Записать» was added and the script was rerun against `next dev` (the build folder was already removed). The click and Enter call the same function (`entry.save`).

Screenshots stay local (`.agent/**/*.png` is ignored); `browser-pass.json` lists every check with its detail.

Telegram is not configured in the local environment. A message the code composes is written to `TelegramLog` with «bot not configured»; the check reads that row. The text is saved as `raw/telegram-violation-after-edit.txt`. A real delivery to Telegram was not exercised.

## Acceptance criteria

### AC1 — Entry row («Записи строками»): PASS
- The first empty row is an entry row on the current month for a person who may fill: `rows.entry-row`; not on a past month: `rows.no-entry-on-past-month`; a cook fills through it: `author.inline-record`.
- Controls by type: `rows.cell-controls`, `rows.control-kinds` — number → text input, yes/no and checkbox → segments, choice → select, photo → button «В окне»; the text control is used in `rows.violation-saved` («Что сделали с наледью»). Scale has the same input as number; its choice of control and parsing are covered by unit tests (`own-journal-inline.test.ts`), not by the browser.
- Tab left to right, ending at the save button: `rows.tab-order`. Keys set answers: `rows.keys-set-answers`.
- Enter saves: `rows.enter-saves`, `rows.saved-toast`. The save button saves: `rows.save-button-saves`.
- After saving the record is a row, the entry row is empty, focus in its first cell: `rows.record-on-sheet`, `rows.entry-reset-focus-first`.
- A value outside the norm is tinted before saving: `rows.violation-tint` (`03-rows-entry-violation.png`).
- A criterion hidden by a condition has no control until the condition holds: `rows.hidden-criterion-no-control`, `rows.condition-shows-criterion`.
- On paper the entry row is an empty line of the same height as the other empty lines: `print.entry-is-empty-line` (`10-rows-print.png`).
- Below 640 px it is a plain empty line and «Заполнить» stays: `phone.plain-empty-line` (`17-phone-rows.png`).

### AC2 — Entry column («По дням»): PASS
- Today's column is an entry column while today has no record: `days.entry-column-today` (`12-days-entry-empty.png`).
- Tab goes down: `days.tab-goes-down`. Enter saves: `days.enter-saves`.
- With a record the column shows it, the entry column is gone: `days.column-shows-record` (`14-days-edited.png`).

### AC3 — Same rules as the dialog: PASS
- An empty required criterion is marked in its cell, nothing saved: `rules.required-marked`, `rules.required-message` (`04-rows-entry-required.png`). Text that is not a number: `rules.not-a-number`. An empty row: `rules.empty-row-not-saved`.
- A comment asked by the logic opens the dialog with the typed answers and the reason line: `rules.comment-opens-dialog`, `rules.dialog-keeps-typed`, `rules.comment-record-saved`, `rules.entry-empty-after-dialog`, `rules.note-on-sheet` (`05-dialog-comment-reason.png`).
- A required criterion without a cell control (date and time) opens the dialog: `rules.control-opens-dialog`, `rules.control-record-saved`.
- Evidence asked by the logic (a photo) → dialog with the reason «подтверждение»: covered by the unit test of `inlinePlan`, not by the browser.
- A server refusal is shown and the row keeps what was typed: `rules.server-refusal-keeps-row`.
- Free tariff: `free.enter-opens-paywall`, `free.no-entry-row` (after reload the row is not offered), `free.feature-off`.

### AC4 — «Как в прошлый раз»: PASS
- Absent without an earlier record: `repeat.absent-without-record`. Present after one: `repeat.button`.
- Fills the cells from the latest record, nothing saved until the person saves: `repeat.fills-cells`, `repeat.saved-after-change` (`06-rows-repeat.png`).
- The comment is not copied: `repeat.comment-not-copied`. The same button in the dialog: `repeat.in-dialog` (`07-dialog-repeat.png`).
- Which types are copied and which never are (photo, signature, date and time), a changed type, a removed option, a number outside the limits, a switched-off criterion: unit tests of `repeatAnswers`. The browser covers number, yes/no and the comment.
- «In the person's area»: the page takes the latest of the records the viewer sees through the same area filter as the sheet. The demo company has no objects, so the filter itself is covered by reading, not by a browser check.

### AC5 — Correcting a record: PASS
- A manager corrects any record (pencil on every row): `edit.pencil-on-every-row-for-manager`, `manager.corrects-yesterday`.
- The author corrects their own record of today and no other: `author.pencil-only-own`, `author.corrects-own-today`, `author.foreign-record-403`, `author.yesterday-403`, `author.yesterday-no-pencil`; the author has no delete: `author.no-delete`. The day is counted in the organization's time zone: unit tests of `canCorrectRecord`.
- The dialog opens with the record's answers: `edit.dialog-has-record` (`08-dialog-edit.png`).
- Saving keeps `completedAt` and the author, sets `editedAt`, `editedById`, `editedByName`: `edit.keeps-time-and-author`, `edit.mark-fields`. Saving without a change leaves the record unmarked: `edit.unchanged-no-mark`.
- Validation against the record's own structure: `edit.validates` (400 with the cell error). Stale `updatedAt`: `edit.stale-409`. Without the feature: `free.edit-402`; the pencil opens the tariff dialog: `free.pencil-opens-paywall`.
- Audit log `own_journal.record_edit` with before → after: `edit.audit`.
- A correction that leaves a violation sends the notice, never to the person who corrected: `edit.violation-notice` (the cook corrects, the manager gets one message; `raw/telegram-violation-after-edit.txt`), `edit.violation-recounted` (the manager corrects their own record: no message to themselves).
- Files: `edit.file-to-record` (201 for a record the person may correct), `author.yesterday-no-file` (409), `free.no-file-to-record` (409).
- Area: a record outside the manager's objects answers 404 through the same lookup as the delete of release 1; with no objects in the demo company this branch is covered by reading.

### AC6 — The mark: PASS
- Rows: «испр.» under the time and the line under the table: `mark.row`, `mark.legend` (`09-rows-edited.png`); printed: `print.mark-printed`.
- Days: a star at the signer of the day, the line under the table, the list of records: `mark.days-cell`, `mark.days-legend`, `mark.days-list` (`14-days-edited.png`).

### AC7 — Texts and look: PASS
- Every new text is in `ru.json`, `en.json`, `uz.json`; `message-contract.d.ts` is regenerated; the translation tests are part of the gate. The English and Uzbek screens were not opened in the browser.
- One primary button on the page: `look.one-primary` (the row's «Записать» is soft). Controls are fills, no borders beyond the grid; design rule tests (`one-accent`, `borderless`, `neutral-palette`) pass.
- Both themes: `15-rows-entry-dark.png`, `16-dialog-edit-dark.png`, checked by eye.
- The sheet does not get wider: `rows.sheet-not-wider`, `days.sheet-not-wider` (1240 px with and without the entry line).
- No console errors on the pages of the pass: `console.clean`.

### AC8 — Proof: PASS
- Type check, gate in full mode, unit tests, build and the browser path: the table above.
- Squash-merge to `master` through a green PR: [djdes/hassr-online#451](https://github.com/djdes/HASSR-Online/pull/451), 9 checks successful, merged 2026-12-08T05:40:02Z as `e7cc24059fb8b9dc77f762e497b60c82b6048ebc`.
- Deploy: run `47996044372` «Deploy to production» for that commit finished with `success` at 2026-12-08T05:51:29Z (jobs `Upload tarball`, `deploy`, `Type-check & Targeted tests`, `Full Tests 1/4…4/4` — all `success`).
- Production after the deploy: `https://wesetup.ru/` → 200, `/api/journals/own` → 401 without a session, `/journals/own` → 307 to the login page.
- Deploy note: three nullable columns on `ChecklistInspection` (`editedAt`, `editedById`, `editedByName`), applied by `scripts/apply-safe-schema.cjs`. No new environment variable.

## Found and fixed during verification
- Two unit tests failed on the test's own helper (the same id for a section and its category); the helper was fixed, the code under test was right.
- «Nothing changed» compared answers as JSON text; PostgreSQL returns `jsonb` keys in its own order, so an unchanged record could be marked as corrected. The comparison now sorts keys.
- The violation notice after a correction would have gone to the person who made the correction. They are now skipped (`skipUserId`).
- After saving, the focus did not return to the first cell (cells are disabled while saving); it is now set when saving ends.
- Letter keys for yes/no depended on the keyboard layout («y» is the «н» key on a Russian keyboard). Letters now come from the dictionary of the language; `+ − 1 0` work everywhere.
- Dark theme: controls used colour classes the theme does not map; they now use the mapped ones.
- Phone, card «Расписание» of release 1: the hint was squeezed into a narrow column next to its button; it now wraps above the button (`17-phone-rows.png`).
- Screenshots taken right after a key press showed a control halfway through its 150 ms colour change; the script now waits before each picture. Not a defect of the page.

## Seen during verification, not part of this change
- After a save through `/api/journals/…` a small green check appears for 1.5 s at the corner of the cell touched last. This is the product's «saved» mark (`src/components/motion/motion-presence.ts`), it also works for the entry row.
- `next dev` logs a development-only React warning («Encountered a script tag…») during the login transition. It is absent from the production build; the console check ignores that text.

## Known limits (not in the spec)
- One entry line; a saved row is corrected in the dialog, not in its cells.
- The sheet shows only the last correction; the full history is in the audit log.
- On a phone a record is made through the dialog.
