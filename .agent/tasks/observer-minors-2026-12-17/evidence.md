# Evidence — observer and position journals: the deferred minors

Task: `observer-minors-2026-12-17`. Spec: `spec.md` (frozen, AC1–AC16).
Branch: `claude/cool-knuth-x33fyf`, restarted from `origin/master` 23718c392 (the merged #582); master had not moved
when checked.

| Commit | What |
|---|---|
| 1da70b1bb | All 13 minors (AC1–AC14) with tests |
| next commit | Fixes from the whole-branch review (5 findings) and these artifacts |

## Checks

| Check | Command | Result |
|---|---|---|
| Full suite on 1da70b1bb (pre-commit hook escalated: 133 related files) | `scripts/test-changed.mjs --staged` | `pass=9617, fail=0` (`raw/full-suite-commit1.log`) |
| Full suite with the review fixes (gate escalated: 36 code files vs master) | `npm run test:changed` | exit 0, `pass=9621, fail=0` (`raw/full-suite-review-fixes.log`) |
| Typecheck, current tree | `npm run typecheck` | exit 0, 0 `error TS` (`raw/typecheck.log`) |
| Lint of every changed `.ts/.tsx` | `npx eslint <files>` | 0 errors; 1 warning that was already on master (`redirect` unused in `journals/[code]/page.tsx`) (`raw/eslint.log`) |
| AC test files, current tree (fresh verification pass) | `node --import tsx --test <17 files below>` | exit 0, `tests 128, pass 128, fail 0` (`raw/ac-tests.log`) |

The first commit attempt was stopped by the hook: two older tests still asserted the previous rules
(`observer-access.test.ts`: account deletion refused; `acceptance-sources.test.ts`: `hasFullWorkspaceAccess` in the
acceptance gate). Both were updated to the new rule (AC3, AC1), and the second attempt passed the full suite.

Mutation checks (code reverted with `git checkout` / backup copy, `git diff` clean afterwards):
- bot: removing the observer check in `ppk.ts`, `shift-gate.ts`, `staff-tools.ts` → 3 behavioural tests fail;
- entry page and «Меркурий»: dropping `hasJournalAccess` / `forbidden()` → the vm tests fail;
- `resetOrganizationJournalAcl` made a no-op → the cache test fails.

## Acceptance criteria

| AC | Code | Tests | Verdict |
|---|---|---|---|
| AC1 observer without management controls; toast on refused write | `role-access.ts` `canManageWorkspace`; dashboard (catch-up, journal settings link, «Включить», close-day card), `/journals` (configure set, bulk create, toggles), `/journals/[code]` (12 gates + «Новая запись» hidden for the observer), document page (sensor toggle, acceptance manage); `observer-write-notice.ts` + `components/layout/observer-write-notice.tsx` mounted in `observer-banner.tsx` | `observer-minors.test.ts` (canManageWorkspace, observerRefusalFrom, notice burst/cleanup, page wiring), `dashboard-journals.test.ts`, `journal-title-controls.test.ts`, `acceptance-sources.test.ts` | PASS |
| AC2 sign-in token carries observerSections | `issue-session.ts` (`sessionObserverSections`, elevated for «Войти как») | `issue-session.test.ts` (module run in vm, token captured: own sections, role sections, none for others / «Войти как») | PASS |
| AC3 observer may delete own account; profile/complete refused | `observer-access.ts` allowlist | `observer-minors.test.ts`, `observer-access.test.ts` | PASS |
| AC4 «авто» from all position rows | `api/users/[id]/access/route.ts` (`positionAccess.length`; `position.journalCodes` = all rows, preset codes still enabled only) | `checklist-access-api.test.ts` (route run in vm: disabled-only list position is not «auto», old empty position stays «auto») | PASS |
| AC5 bot actor like the session | `bot/journal-visibility.ts` `botJournalActor`; `handlers/inline.ts`, `handlers/edit.ts` | `observer-minors.test.ts`, `bot/journal-visibility.test.ts` | PASS |
| AC6 journal-side writers reset the ACL cache | `position-journals.server.ts` `resetOrganizationJournalAcl`; distribution, journal-responsibles, apply-presets (in `finally`), onboarding/apply | `observer-minors.test.ts` (real cache filled, reset, fresh read), writer wiring | PASS |
| AC7 doc comment above `isObserverMember` | `permission-presets.ts:252` | read | PASS |
| AC8 matrix: «Авто» off / «Все» tick only enabled journals, disabled marked | `access-matrix-state.ts` (`matrixSelectableCodes`, `matrixRowWithAll`, `matrixRowAllOn`), matrix component, settings page loads `disabledJournalCodes` | `observer-minors.test.ts` | PASS |
| AC9 design-system Checkbox, surface token | `observer-sections-field.tsx`, `observer-sections-card.tsx` | `role-presets-messages.test.ts` (render: `data-slot="checkbox"`, no visible raw input; card token) | PASS |
| AC10 no half-made position | `job-position-create.ts` (delete on `journals-missing` and on a thrown DB error) | `position-journal-options.test.ts` (race: template vanishes; DB error) | PASS |
| AC11 behavioural tests replace source-only checks | `journal-document-visible.ts` used by the document page | `journal-page-acl.test.ts` (entry page, «Меркурий» in vm), `observer-minors.test.ts` (document decision), `bot/observer-bot-writes.test.ts` (handlers run, no DB write) | PASS |
| AC12 observer home straight to the first section | `observer-access.ts` `cabinetHomeHref`; `layout.tsx` (SectionFrame, Header), `header.tsx` `homeHref` prop | `observer-minors.test.ts` | PASS |
| AC13 list position without rows: hygiene and medical records | `position-journals.ts` `positionJournalsLabel`; `positions-page-client.tsx`; `position-journals-summary.tsx` (`defaultJournals`) | `observer-minors.test.ts`, `position-journals-ui.test.ts` (render, 3 locales), `qr-access-windows.test.ts` | PASS |
| AC14 texts in ru/en/uz, `i18n:types` | `readOnlyToast`, `journalOff`, `journalsDefault`, `defaultJournals` (replaces `unset`); `message-contract.d.ts` regenerated | render tests in 3 locales; full suite (catalog tests) | PASS |
| AC15 checks | see «Checks» | — | PASS |
| AC16 delivery | PR from `claude/cool-knuth-x33fyf`, squash-merge once green; no schema change | — | PASS_ON_MERGE |

AC test files: `src/lib/observer-minors.test.ts`, `src/lib/issue-session.test.ts`, `src/lib/observer-access.test.ts`,
`src/lib/checklist-access-api.test.ts`, `src/lib/bot/journal-visibility.test.ts`, `src/lib/position-journal-options.test.ts`,
`src/app/(dashboard)/settings/role-presets/role-presets-messages.test.ts`, `src/lib/journal-page-acl.test.ts`,
`src/lib/bot/observer-bot-writes.test.ts`, `src/lib/mercury/page-access.test.ts`,
`src/components/staff/position-journals-ui.test.ts`, `src/components/staff/qr-access-windows.test.ts`,
`src/components/dashboard/dashboard-journals.test.ts`, `src/components/journals/journal-title-controls.test.ts`,
`src/lib/acceptance-sources.test.ts`, `src/i18n/access-matrix-localization.test.ts`, `src/lib/position-journals.server.test.ts`.

## Whole-branch review

A fresh read-only reviewer read `git diff 23718c392 -- src` against the spec. No Critical findings. Five findings, all
fixed in one pass, each with a test that failed first:

1. The notice's cleanup restored the fetch it captured even when another wrapper (stale-copy guard) sat on top →
   `installObserverRefusalNotice` restores only its own wrapper. Test: «refusal notice cleanup never removes a fetch
   wrapper installed after it».
2. Matrix «Все» replaced the row, silently dropping a disabled journal the position already had → `matrixRowWithAll`
   keeps existing codes. Test: «matrix «Все» and «Авто» off keep disabled journals…».
3. With only disabled journals in view the row button showed «Снять» as «all on» → `matrixRowAllOn` needs at least one
   visible enabled journal. Test: «matrix row button…».
4. A thrown DB error in `writePositionJournals` still left the position → delete and rethrow. Test: «создание: запись
   журналов упала с ошибкой базы…».
5. `apply-presets` skipped the cache reset when the document cascade threw mid-loop → reset in `finally` after any
   written rows.

## Rulings

- `/api/profile/complete` stays refused to observers: it rewrites the organization (the questionnaire is hidden from
  them anyway). Account deletion is allowed: for a non-owner it anonymizes only their own account; an owner is sent to
  company deletion, which stays refused. Cost if wrong: an observer can remove themselves from slots — the same as
  being archived.
- The document page's not-found decision is a tested helper; the page's wiring stays a source check (the page has
  ~130 imports). Cost if wrong: a future refactor of the call site goes unnoticed until review.
- Minor 1 is scoped to the four journal screens plus the toast; a read-only mode for every document grid is a
  non-goal (writes there are refused by the server, the toast explains). The catch-up link and «Новая запись» on the
  entry-list journal are hidden too — they are write controls on the same screens.
- The access window now sends all of the position's journal codes (disabled included) in `position.journalCodes`;
  the summary already handles them. `positionPresetCodes` (personal-access preset) stays enabled-only.
- Timesheet import: in the rare race where a template vanishes between check and write, the employee now gets
  «noPosition» instead of being put into a half-made position.
- Matrix «Все» / «Авто» off: union with what the row already has (never add a disabled journal, never drop one).
- Lint: added the repo's standard `react/no-children-prop` disable line to `dashboard-journals.test.ts` (its two
  errors were already on master); the `redirect` unused-import warning in the journal page predates this task.

## Deferred minors

- Matrix, layout/header, observer strip and «writers reset» wiring are covered by source checks, not rendered or run.
- No test for `issueSession` when the user lookup fails (it falls back to the default observer sections — safe side).
- No local browser pass for this task (render tests in 3 locales cover the changed texts and the checkbox).
- The bot's linked-user lookups do not exclude archived people (`isActive: true` only) — predates this task.

## Deploy

No schema change, no new env vars. Code-only deploy; PM2 restart of the app and the Telegram poller as usual.
