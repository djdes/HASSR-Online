# Evidence — unified edit dialogs, part 2 (2026-12-10)

Spec: `spec.md` (frozen before implementation). Branch `claude/sweet-meitner-hkbq4x`,
brought up to `origin/master` e8a72ea0c (climate rooms, `#474`) before
the commit; conflicts resolved (areas page, dictionaries) and every check below was
rerun after the merge unless marked "pre-merge".

## Checks

| Check | Result | Raw |
|---|---|---|
| `npm run typecheck` (after merge and last edit) | exit 0 | — (no output besides the banner) |
| ESLint on the 43 changed TS files | 0 errors, 4 warnings, all pre-existing at HEAD (`Date.now` in equipment page, unused `includedEmployeeIds`, `onIssued` deps) | `raw/eslint-changed-files.log` |
| Related tests (66 files that read changed sources, incl. master's new climate tests) | 370 tests: 369 pass, 1 fail → fixed (master's areas assertion, see AC5.2), rerun 5/5 | `raw/related-tests-after-merge.log` |
| Targeted rerun after last climate edit | 47/47 pass | — |
| Pre-commit gate (`test-changed --staged`, auto-escalated to the full suite: 115 related files > 80), final run | **pass=8890, fail=0**, commit `31b43175a` created; earlier runs and their fixes below | `raw/commit-hook-gate.log`, `raw/commit-hook-gate-run1.log`, `raw/commit-hook-gate-run2.log` |
| Fresh `npm run typecheck` on the committed tree | exit 0 | — |
| Browser checks on the local app (Postgres 16 + `next dev`, demo org) | all pass | `raw/browser-checks-run1.txt`, `raw/browser-checks-run2.txt`, `raw/api-checks.txt`, `raw/climate-checks*.txt`, `raw/wizard-copy-checks.txt`, screenshots `raw/c*.png` |

## Acceptance criteria

| AC | Verdict | Proof |
|---|---|---|
| AC1.1 object staff tiles → Staff employee window, place kept | PASS | `raw/browser-checks-run2.txt`: tile href `/settings/users?place=<point>&edit=<user>`, click opens «Редактировать: Петрова Н.А.»; `unified-edit-dialogs-2.test.ts` AC1.1; `c4`, `c5` |
| AC1.2 «Объекты» card: no checkbox editor; names → window; add link | PASS | run2: add link `?place=X&add=X`, 1 name link, 0 checkboxes; test AC1.2; `c6` |
| AC1.3 hygiene/health new person via StaffAddFlowDialog; QuickAddEmployee gone; onCreated has userId | PASS | run2: «Добавление должности · Сотрудники» window from «Завести нового сотрудника» (demo org has no staff-category position, so step 1); test AC1.3; `c7` |
| AC2.1 linked cold row → canonical EquipmentDialog; journal window keeps reading mode/delete/add | PASS | run1: summary + «Открыть карточку оборудования», name input hidden, card «Редактировать оборудование»; `c1`, `c2`, dark `c11` |
| AC2.2 card save → unit + active cold docs, norms and name | PASS | run1: rename in card → journal row «Холодильник для мяса №2»; `cold-equipment-document.test.ts` name-sync test; `c3` |
| AC2.3 one endpoint `GET /api/equipment/[id]/editor`, org + point scope | PASS | route uses `hasFullWorkspaceAccess` + `objectPointResponse`; helper `src/lib/equipment-editor.server.ts`; test AC2 |
| AC3.1 area rename → mirror room rename | PASS | `raw/api-checks.txt`: PUT area 200, room «E2E Кладовая сухая» |
| AC3.2 area delete → mirror room delete | PASS | api-checks: DELETE 200, room left 0 |
| AC3.3 copy-rooms creates mirror areas | PASS | api-checks: office areas 0 → 5 for 5 copied rooms |
| AC3.4 case-insensitive duplicate room → 409 | PASS | api-checks: «e2e кладовая» after «E2E Кладовая» → 409 |
| AC3.5 onboarding equipment → object room | PASS (source) | `setup-wizard-steps.tsx` `resolvePlace()`; test AC3; not clicked through the onboarding UI |
| AC4.1 legacy climate row → linked room, room card opens | PASS | `raw/climate-checks-after-merge.txt`: one room, one row, row norms 10…15 °C kept in the room (not the new 18…25 default), card stays open; `c12`, `c15` |
| AC4.2 removal via room window / row delete | PASS (source) | legacy `RoomDialog`/`handleDeleteRoom` removed; climate-off and row delete paths unchanged |
| AC5.1 move room to another object (+ 409 on clash) | PASS | api-checks: PATCH 200, room and area in office; same-name target → 409; UI field `data-room-move` in run2, `c8` |
| AC5.2 no workshop description in UI | PASS | run2: «Описание» count 0 on `/settings/areas`; tests AC5 + updated `climate-off-qr.test.ts`; `c9` |
| AC6.1 wizard draft in sessionStorage, resume/restart, cleared on create | PASS | run2: banner after reload, resumed name «Черновик e2e»; `point-wizard-draft.test.ts`; `c10` |
| AC6.2 copied rooms tunable, donor settings, PATCH after copy | PASS | `raw/wizard-copy-checks.txt`: 5 icons, donor card shows cleaner Петрова, «настроено»; `c13`, `c14` |
| AC7.1 guard test per endpoint family | PASS | `src/lib/canonical-writers.test.ts` 6/6 (incl. scanner self-test; stale allowlist entries also fail) |
| AC8.1 dead dialogs deleted | PASS | test AC8 |
| AC8.2 one sensor helper on both pages | PASS | `equipment-sensor.test.ts` |
| AC8.3 PDFs only with `CAPTURE_ENGLISH_VERSION_PDF=1` | PASS | test AC8; `git status` clean for `.agent/tasks/english-version-1375e736/` after test runs |

## Found and fixed during verification

- Typecheck: climate client `linkLegacyRoom` typing + a leftover 2-argument
  `handleSaveRoom` call from the «Связать» button (now `linkLegacyRoom(room, match.id)`).
- After merging master (new rooms start with climate and join the journal): the room
  created for a legacy row now always takes the row's norms (`created` flag).
- `router.refresh()` inside the legacy link remounted the whole climate client and closed
  the just-opened room card after ~3 s (reproduced with a mount/unmount trace). The
  refresh now runs when the card closes (`refreshOnEditorClose`), immediately for
  «Связать» and on errors; test AC4 pins this.
- Guard tests that pinned replaced code: `point-people-routes.test.ts` (cleaners are
  checked against the room's target object) and master's `climate-off-qr.test.ts`
  (description column is gone entirely, not filtered).
- First full-suite gate run (pass=8888, fail=2, `raw/commit-hook-gate-run1.log`):
  - `smartlife-connect.test.ts` renders the «Оборудование» page in a sandbox that
    stubs every `@/lib/*` module with `{}`; the page now uses the shared
    `hasTemperatureSensor` (AC8.2), so the sandbox gets the real helper.
  - `neutral-palette.test.ts`: the generated palette still had a rule for a class
    used only by a deleted dead dialog; regenerated with `npm run palette:neutral`.
  Both fixed and rerun (9/9 with `borderless.test.ts`), then the gate ran again.
- Second full-suite gate run (pass=8889, fail=1, `raw/commit-hook-gate-run2.log`):
  `deploy-ctl.test.ts` («ctl.sh start / follow») — flaky, not caused by this diff
  (failed 2 of 9 isolated runs of the unchanged file, different subtests). Two races:
  - `ctl.sh follow` read the status file while `echo … > status` had just emptied
    it and reported «непонятный статус «»» → exit 1 for a successful deploy.
    Reproduced directly: 2 of 40 start/follow pairs. Fix: an empty status is
    "in progress" (same alive check). After the fix: 0 of 80.
  - The test checked «замок снят» the instant `follow` returned, but the worker's
    `trap EXIT` removes the lock just after writing «success». The test now waits
    (≤ 15 s) for the lock to go, then asserts. File after both fixes: 12/12 runs green.

## Notes

- Local-only fixture changes for the checks (demo org): one employee assigned to the
  test object, test rooms/areas, climate row resets. Not part of the diff.
- No schema change. Deploy runs as usual (no new seeds or env).
