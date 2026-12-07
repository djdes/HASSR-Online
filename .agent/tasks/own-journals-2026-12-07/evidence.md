# Evidence — own journals (constructor)

Task: `own-journals-2026-12-07`. Spec: `spec.md` (frozen before implementation, AC1–AC9).
Code under test: branch `claude/stoic-johnson-3xk7d9`, commit `5ba5de403` (contains `origin/master` `2041ca1da`).
Checked at: 2026-12-07T20:37:10Z.

## Commands rerun on the current code

| Check | Command | Result | Artifact |
|---|---|---|---|
| Types | `npm run typecheck` | no errors, exit 0 | `raw/typecheck.log` |
| Tests (gate) | `npm run test:gate` — full mode, because `prisma/schema.prisma` is changed on the branch | pass 8700, fail 0, exit 0 | `raw/test-gate.log` |
| Unit tests of the feature | `node --import tsx --test` over 9 test files (own journals, sheet, tariff, catalogue, menu, routes, design rules) | pass 151, fail 0 | `raw/unit-tests.log` |
| Lint | `npx eslint` over every file changed on the branch | no errors, no warnings | — |
| Browser | `node .agent/tasks/own-journals-2026-12-07/raw/browser-pass.cjs` against the production build (`next start` on `.next-verify`) and a local PostgreSQL with the demo company | 77 of 77 checks pass | `raw/browser-pass.json`, screenshots `raw/*.png` |
| Production build | `NEXT_DIST_DIR=.next-verify npm run build` | built, exit 0 | `raw/build.log` |
| Schema guard | `scripts/lib/schema-safety.cjs` over the SQL this branch adds | accepted: 2 statements (`ADD COLUMN kind`, `ADD COLUMN sheet`, `CREATE INDEX`) | — |

Screenshots are written next to the script; the repository ignores `.agent/**/*.png`, so they stay local. `browser-pass.json` is the record that is committed: it lists every check with its detail.

## Acceptance criteria

### AC1 — Tariff: PASS
- `src/lib/tariff-plans.ts`: feature `ownJournals`, on for trial / «Стандарт» / «Премиум» / «ВИП» / legacy paid, off for free; `withoutFeatures` (paused organization) switches it off. Tests in `src/lib/tariff-plans.test.ts` («Стандарт», «приостановленная организация теряет и «Свои журналы»», «Премиум», «ВИП», legacy).
- Comparison row and the «Стандарт» card: `src/lib/plan-catalog.ts`, test `src/lib/plan-catalog.test.ts`; texts `landingComponents.tariffs.rows.ownJournals` and `…features.ownJournals` in ru, en, uz.
- API refusal: browser checks `free.api-create-402`, `free.api-edit-402`, `free.api-fill-402` — each answers `402 billing_feature_locked`; on a paid account `api.unlocked-on-paid`.

### AC2 — Model: PASS
- `prisma/schema.prisma`: `ChecklistTemplate.kind` (default `"checklist"`), `ChecklistTemplate.sheet` (nullable JSON), index `(organizationId, kind, archived)`. Nothing else in the schema is touched; the production schema guard accepts the generated SQL as additive.
- Checklists and journals do not see each other: browser check `model.checklists-hide-journals`; journal lists query `kind = "journal"` only (`src/lib/own-journals.server.ts`).
- A record is a completed `ChecklistInspection` of the journal and carries its own structure snapshot: `src/lib/own-journal-sheet.ts` builds a row from the record's definition; tests «лист своего журнала: запись строкой».

### AC3 — Constructor: PASS
- Palette of 12 blocks («Раздел», 7 scored, 4 unscored): `builder.palette`.
- Drag and drop: `dnd.palette-to-end`, `dnd.palette-before-first` with the insert line visible (`dnd.insert-line-shown`, screenshot `05-builder-dragging.png`), `dnd.insert-line-after-jump` (the pointer stops right after entering a row), `dnd.escape-cancels`, `dnd.reorder-criterion`, `dnd.palette-to-other-section`, `dnd.reorder-section`.
- Button alternatives: `section.add-button`, `section.step-button`, `palette.plus-and-double-click`; a criterion has «выше / ниже / копия / удалить» in its editor.
- Editor in place: `editor.quick-comment`, `editor.norm`; the full logic settings of the checklist engine are under «Баллы, условия и подтверждения».
- Live sheet: `sheet.live-column`, `sheet.click-selects-criterion`, `sheet.sample-row`, `sheet.days-form`, `sheet.rows-form`.
- Saving: `builder.autosave`; conflict: `conflict.foreign-save`, `conflict.not-overwritten` (`08-builder-conflict.png`).
- Structure operations are pure functions with unit tests: `src/lib/own-journals.test.ts` («структура в два уровня», «норма и быстрая логика»).

### AC4 — Journal page: PASS
- Paper header and frequency row: `page.paper-header` (`09-journal-empty.png`); «Итог, %» and «Примечание»: `page.total-column`.
- Filling: required comment on a bad answer (`fill.comment-required`), saved record on the sheet (`page.record-on-sheet`), two red cells for two violations (`page.violations-red`, `11-journal-filled.png`). Early stop and photo requirements come from the checklist engine the form reuses (`ChecklistQuestionForm`), covered by its own tests in the gate.
- Print shows the sheet only: `print.sheet-only` (`12-journal-print.png`).
- Sheet layout (columns, cells, month and days) is unit-tested: `src/lib/own-journal-sheet.test.ts`.

### AC5 — Entries: PASS
- «Журналы объектов»: header button `entry.points-header`, chip `entry.points-chip`, first row of the picker `entry.points-picker-first-row`.
- Company with several objects: `points.cards-per-object`, `points.journal-on-every-object`, remove `points.remove-from-one-object` + `points.remove-saved`, picker offers the journal `points.picker-offers-journal`, add back `points.add-back`, wizard opened from an object has it preselected `points.wizard-presets-object` (`23`–`25` screenshots).
- «Все журналы»: `entry.all-journals-strip`, empty search `entry.empty-search`; menu item `menu.item`; «Настройка журналов» `entry.journal-settings`; checklist «Сделать журналом» `entry.checklist-make-journal`, `entry.checklist-prefills-name`.
- Creation in three steps with three ways to start: `wizard.three-starts`, `wizard.created` (from scratch), `entry.checklist-prefills-name` (from a checklist), `excel.sample-downloads` + `excel.journal-built-from-file` (from Excel: the sample is downloaded and uploaded back, the constructor opens with the structure of the file).

### AC6 — Free tariff: PASS
- Entry visible with the caption «Стандарт»: `free.entry-visible-with-caption` (list), `free.points-entry-with-caption` («Журналы объектов»).
- Tariff dialog: `free.paywall`, `free.points-paywall` (`19-free-paywall.png`, `22-free-points.png`).
- Existing journal opens (`free.journal-opens`, `free.read-only-strip`), «Заполнить» and «Изменить журнал» lead to the dialog (`free.fill-opens-paywall`, `free.edit-opens-paywall`), the constructor is closed (`free.builder-closed`).

### AC7 — Access: PASS
- Build and change: `journals.manage` (`requireOwnJournalAccess` in `src/lib/own-journals.server.ts`, the edit page answers `forbidden()` without it).
- Read and fill: `hasJournalAccess(…, custom_checklists)` on the pages, `canWriteJournal` for filling; a journal outside the person's objects is not returned (`ownJournalInArea`, tests «свой журнал: точки»); records are filtered by `checklistInspectionsInArea`.
- Every query takes the organization from the session through `getActiveOrgId` (pages) or the API auth helper (routes).

### AC8 — Texts and look: PASS
- 277 keys of the `ownJournals` namespace in each of `ru.json`, `en.json`, `uz.json`; `message-contract.d.ts` regenerated; `src/lib/navigation-localization.test.ts` and the i18n contract tests pass in the gate.
- Design rules: `src/app/one-accent.test.ts`, `src/app/borderless.test.ts`, `src/app/neutral-palette.test.ts` pass (palette regenerated).
- Dark theme switched the way the cabinet does it: `dark.theme-on`, screenshots `13-journal-dark.png`, `13-builder-dark.png`, `13-fill-dark.png`, `13-list-dark.png`, `13-points-dark.png`; back to light `dark.theme-off`.
- Phone width (390 px): `mobile.list-fits`, `mobile.journal-fits`, `mobile.fill-opens`, `mobile.builder-fits`, `mobile.section-name-readable`, `mobile.editor-fits`.
- Menu label «Свои журналы» is one line (`01-menu.png`).

### AC9 — Proof: PENDING_MERGE
- Type check, gate, unit tests and the browser pass: the table above.
- Squash-merge to `master` through the PR: recorded in `evidence.json` after the merge.
- Deploy note: two additive columns and one index on `ChecklistTemplate`, applied by `scripts/apply-safe-schema.cjs`; existing templates stay checklists (`kind` defaults to `"checklist"`).

## Found and fixed during verification
- Phone width: the section header of the constructor squeezed the name field to a few pixels. Fixed in `own-journal-builder.tsx` (the controls wrap), check `mobile.section-name-readable`.
- Insert line: one browser run did not show the line although the block dropped in the right place. Cause: the line was placed in `onDragMove` only, and dnd-kit 6.3.1 reads the drop target there before it updates it (`node_modules/@dnd-kit/core/dist/core.esm.js`, the two effects around `onDragMove` / `onDragOver`), so a pointer that stops right after entering a row leaves the line behind. Reproduced with a single pointer jump: 0 of 6 before the fix, 6 of 6 after. Fixed by updating the line in `onDragOver` too; check `dnd.insert-line-after-jump`.
- `neutral-palette.css` was stale after the new components: regenerated with `npm run palette:neutral`.

## Seen during verification, not part of this change
- `src/lib/deploy-ctl.test.ts` (tests of `scripts/deploy/ctl.sh`) fails about once in 5–10 runs, each time in a different subtest of «ctl.sh start / follow». The branch changes neither that test nor anything under `scripts/deploy/`, the files are identical to `origin/master`, and the test fails the same way when run alone. One gate run on this code ended `pass 8699, fail 1` because of it (`raw/test-gate.first-run.log`); the rerun is in `raw/test-gate.log`. Left as it is: the deploy control script is outside the frozen scope.
- On the local production server (`next start`) the login page keeps one prefetch of the landing page (`GET /?_rsc=…`) pending, so the page never reaches `networkidle`. The landing answers a direct request in 0.2 s. The browser script waits for `load` and a soft idle instead. The login page is not touched by this branch.

## Known limits (not in the spec)
- Filling needs access to the «Конструктор чек-листов» journal; there is no separate access list per own journal.
- A saved record is not edited: a manager deletes it and fills it again.
- With «Вся организация» the sheet shows the records of all objects of the person's area together.
- No assignments, reminders, TasksFlow tasks, Telegram Mini App form or server-side PDF for own journals: printing is the browser's print of the sheet.
