# Evidence — «Доступ к QR» и журналы должности

Task: `qr-access-position-journals-2026-12-15` · Spec: [spec.md](spec.md) (frozen) · Plan: [plan.md](plan.md)
Branch `claude/exciting-goldberg-ubn24e`; `origin/master` merged in twice: 23a05bf04 (bd6020705) and f8990ef00 (ca0aca2e1).

## Commits

| Commit | What |
|---|---|
| 235ca0e00 | Spec, plan; pure rules `src/lib/position-journals.ts` + tests |
| 815ae22b3 | Type fix for audit action `iiko.staff_sync` (master later made the same fix; the merge keeps master's files, so the net diff no longer carries it) |
| 7f53c214c | `User.qrAccess`, position journals on the server (defaults, validation, propagation, position change) |
| d5d72fae5 | Routing exception: hygiene / med_books tasks stay with never-configured positions |
| a7921b6f1 | QR enforcement: rosters, sticker pages, journal QR, PIN pass, PIN request, tablet unlock, offline packs |
| 46dcd236a | Windows: «Доступ к QR» switch, «Журналы должности» line with «Настроить», journal picker in the position window, access window without the journal block |
| aa5270e40 | «Отмечены: …» above the position window's journal list; «QR выключен» mark on one line; test for `qrAccess` on staff creation |
| bd6020705 | Merge of `origin/master` |
| f9566fbfa | Review fixes ([problems.md](problems.md)): hygiene / med-book rows, TasksFlow tasks and the responsible auto-pick keep people of unconfigured positions; «Выбрать все» in the position window saves (only journals with a template, no checklist builder), create refuses a picked journal without a template; position saves keep the person's checklist-builder grant |
| f49eeff26 | Evidence after the review fixes, [problems.md](problems.md) |
| ca0aca2e1 | Merge of `origin/master` f8990ef00 («Общий планшет 2-в-1»): no conflicts; `npm run i18n:types` and the QR fallback generator give no diff; the new tablet pack is built from the QR-filtered offline pack and tablet unlock still refuses QR-off people |

## Checks after the review fixes (f9566fbfa)

| Check | Result | Log |
|---|---|---|
| `npm run typecheck` on the merge ca0aca2e1 | exit 0 | [raw/typecheck-merge2.log](raw/typecheck-merge2.log) |
| `npm run test:gate` on the merge ca0aca2e1 (escalated to the full run) | pass=9462, fail=0 | [raw/test-gate-merge2.log](raw/test-gate-merge2.log) |
| `npm run typecheck` | exit 0 | [raw/typecheck-fix.log](raw/typecheck-fix.log) |
| Full test suite (`test:changed` escalates on this branch: `prisma/schema.prisma` differs from master) | pass=9442, fail=0 | [raw/test-gate-fix.log](raw/test-gate-fix.log) |
| `npx eslint` on the 16 files the fixes changed | 0 errors; 3 warnings, all pre-existing on master (TasksFlow route) | [raw/eslint-fix.log](raw/eslint-fix.log) |
| Live on the local Postgres: who the hygiene / med-book / cleaning lists contain; «Выбрать все» create + edit in a rolled-back transaction | as expected, see AC5, AC6, AC9 | [raw/live-fix-check.log](raw/live-fix-check.log) (script: [raw/live-fix-check.ts.txt](raw/live-fix-check.ts.txt)) |

## Checks on the merge commit bd6020705 (before the review)

| Check | Result | Log |
|---|---|---|
| `npm run typecheck` | exit 0 | [raw/typecheck-merge.log](raw/typecheck-merge.log) |
| Full test suite (pre-commit of the merge escalated to the full run: 133 related test files) | pass=9425, fail=0 | [raw/test-gate-merge.log](raw/test-gate-merge.log) |
| `npx eslint` on the 52 changed `src` files | 0 errors, 1 warning (pre-existing on master, `staff-dialogs.tsx` `onIssued`) | [raw/eslint-changed-files.log](raw/eslint-changed-files.log) |
| Local Postgres + `next dev`: API run | as expected, see AC6–AC7 | [raw/api-check.log](raw/api-check.log), [raw/db-after-api-check.txt](raw/db-after-api-check.txt) |
| Local QR page (`/journal-fill/<org>/hygiene?token=…`) | QR-off person absent and not selectable | [raw/ui-check.log](raw/ui-check.log), [raw/qr-live-check.log](raw/qr-live-check.log) |
| Screenshots, light and dark (`raw/light-*.png`, `raw/dark-*.png`, git-ignored by the repo's `.agent/**/*.png` rule) | windows reviewed in both themes | [raw/ui-check.log](raw/ui-check.log) |

## Acceptance criteria

| AC | Status | Proof |
|---|---|---|
| AC1 Data | PASS | `prisma/schema.prisma` `qrAccess Boolean @default(true)`; `POST /api/staff` schema + `createStaffMember` (`staff-create-qr-access.test.ts`: default on, off kept, route passes it — mutation-checked); `PUT /api/users/[id]` (`route.test.ts` «Доступ к QR» выключается и включается в карточке); api-check: `PUT Иванова qrAccess=false → 200`, DB `qrAccess=f` |
| AC2 Add window | PASS | `staff-dialogs.tsx` `StaffAddFlowDialog`: `useState(true)` sent as `qrAccess`, `PositionJournalsSummary` under the select (`qr-access-windows.test.ts` test 1); summary texts in ru/en/uz incl. «видят все журналы», nothing for commission, «Настроить» only with `canEdit` (`position-journals-ui.test.ts` summary tests) |
| AC3 Edit window | PASS | `StaffEditEmployeeDialog`: switch shows `employee.qrAccess !== false`, patch only when changed; summary follows the select, also for a not-yet-saved position (`qr-access-windows.test.ts` test 2; screenshots `*-04`, `*-05`) |
| AC4 Access window | PASS | `staff-access-dialog.tsx`: no journal block, no `PUT /api/users/[id]/access`; QR switch saved via `PUT /api/users/[id]` only when changed; position line with «Настроить» (`qr-access-windows.test.ts` test 3; screenshots `*-06`, `*-07`); `GET /api/users/[id]/access` returns `user.qrAccess` + position (api-check line) |
| AC5 Position window | PASS | `positions-page-client.tsx` + staff page position window: `PositionJournalsField` (search, presets, «Выбрать все», «Снять все», «Отмечены: …»); create pre-ticks hygiene + med_books, commission none; edit opens current codes; some → none refused (`position-journals.test.ts` window-rule tests, `qr-access-windows.test.ts` test 4, `position-journals-ui.test.ts` field tests); `?edit=<id>` opens the window and is dropped on close (ui-check: «after closing ?edit window the address is /settings/positions»); row counts (screenshot `*-01`). Review fix: the window offers only journals with a template (`positionJournalOptions`), so «Выбрать все» / «Как у управляющего» save on create and edit (`position-journal-options.test.ts`; live: 46 journals, create stores 46 rows, edit saves) |
| AC6 Server defaults | PASS | `job-position-create.ts` uses `defaultPositionJournalCodes` (tests: staff/management → hygiene + med_books, commission → none, disabled journal skipped); api-check: POST Повар / Шеф-повар → `["hygiene","med_books"]`, commission → `[]`, unknown code → 400, PATCH `[]` → 400 `journals-required`. Review fix: accepted codes are the journals with a template (`POSITION_JOURNAL_CODES`, checklist builder → 400); a picked journal without a template is refused before anything is created (`position-journal-options.test.ts`, live in a rolled-back transaction) |
| AC7 Propagation | PASS | `position-journals.server.ts` `writePositionJournals` / `syncUserToPosition` (server tests: exact rows for people incl. managers, `canFinalize` kept, empty set leaves people alone, unconfigured position → sees all); `PUT /api/users/[id]` position change in a transaction (`route.test.ts`); api-check: PATCH Повар → `updatedPeople: 2`; DB: Петрова, Соколов strict with the 4 codes rw; Морозов moved to Официант → strict=f, no rows. Review fix: saves and moves keep the person's checklist-builder grant; a person who saw all journals keeps it as a full grant (`position-journals.server.test.ts` «конструктор чек-листов…») |
| AC8 QR enforcement | PASS | `qr-fill-actor.ts` `qrAccessRefusal` → 403 `equipmentFill.errors.qrAccessOff`; callers: journal QR submit (`journal-fill-submit.ts`), object pass (`qr-object-pass.ts`), `/api/qr-fill/pass`, `/api/qr-fill/pin-request`, `/api/kiosk/unlock`; rosters filtered (`journal-roster.ts`, `listFillEmployees qrOnly`, sticker pages, UV lamps, offline pack). Tests: `qr-fill-actor.test.ts`, `journal-fill-qr-only.test.ts`, `journal-roster.test.ts`, sticker page / API localization tests. Live: roster lists 4 people + manager, not Иванова; `?employee=<Иванова id>` is not selected, Петрова's is |
| AC9 Routing safety | PASS | One rule (`keepsDefaultJournalTasks`, `positionJournalUserWhere`, `mayTakeJournalTask`) in every reader that picks people by a journal's positions: `getEligibleEmployees`, `getEligibleEmployeesForJournal`, `loadLegacyEligibleEmployees` (hygiene / med-book document rows, automation staff), `loadSlotRoster` (responsible auto-pick), TasksFlow «раздать на сегодня» (rows and fan-out). `journal-routing.test.ts` (all four readers: hygiene and med_books stay with unconfigured positions, cleaning only for ticked positions, point filter kept), `position-journals.test.ts` (TasksFlow rule + wiring). Live: hygiene and med books list «Повар» plus the unconfigured «Официант» and people with no position; cleaning only «Повар» |
| AC10 Texts and design | PASS | all new keys in ru/en/uz, contract regenerated (`npm run i18n:types` no diff after merge; i18n catalog tests in the full run); fills not borders, single accent; light + dark screenshots; reworded «Как дать доступ» and the access page's journals card; «QR выключен» row mark (`*-08`) |
| AC11 Checks | PASS | typecheck exit 0; full suite 9462/0 on the final merge ca0aca2e1 (9442/0 after the review fixes, 9425/0 on the first merge); new unit tests listed above |
| AC12 Delivery | pending | PR from this branch with master merged in; merge after green CI |

## Notes

- Pre-existing, out of scope: at 1280 px the staff page's three narrow columns let a long name run under the «Изменить» button (rows without the new mark too; the branch changes no row layout).
## Verification

- Fresh whole-branch review: «With fixes», two Critical findings (AC9, AC5/AC6) and two Minor. Both Critical findings were confirmed against the code, fixed test-first (RED → GREEN) and re-verified: typecheck, full suite 9442/0, live check. See [problems.md](problems.md).
- Minor, deferred: `QR_SIGNER_WHERE` used only by a test; `/api/qr-fill/pass` remember-only path sets the cookie for a QR-off employee (every list and save re-checks).
- Every choice the reviewer declined to judge has a ruling in the ledger (`.superpowers/sdd/plan/progress.md`, git-ignored; repeated in the PR).
