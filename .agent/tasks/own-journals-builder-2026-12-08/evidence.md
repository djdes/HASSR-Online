# Evidence — own journals: a simpler constructor (release 3 of 4)

Task: `own-journals-builder-2026-12-08`. Spec: `spec.md` (frozen before implementation, AC1–AC8).
Code under test: branch `claude/stoic-johnson-3xk7d9` on top of `origin/master` `e7cc24059`.
Checked at: 2026-12-08T06:17Z.

## Commands rerun on the current code

| Check | Command | Result | Artifact |
|---|---|---|---|
| Types | `npm run typecheck` | no errors, exit 0 | `raw/typecheck.log` |
| Tests (gate) | `npm run test:gate` — full mode: 85 related test files, above the threshold of 80 | pass 8752, fail 0, exit 0 | `raw/test-gate.log` |
| Unit tests of the feature and the design rules | `node --import tsx --test` over the 7 `src/lib/own-journal*.test.ts` files and `one-accent`, `borderless`, `neutral-palette` | pass 106, fail 0 | `raw/unit-tests.log` |
| Lint | `npx eslint` over every changed and new `src` file | no errors, no warnings | `raw/lint.log` |
| Production build | `NODE_OPTIONS="--use-openssl-ca --max-old-space-size=6656" NEXT_DIST_DIR=.next-verify npm run build` | built, exit 0 | `raw/build.log` |
| Browser, production build | `node .agent/tasks/own-journals-builder-2026-12-08/raw/browser-pass.cjs` against `next start` on `.next-verify` and a local PostgreSQL with the demo company | 89 of 89 checks pass, twice in a row | `raw/browser-pass.json`, `raw/browser-pass.log`, screenshots `raw/*.png` |

Before the build the same script passed 88 of 88 against `next dev` (without the check `scoring.from-checklist-on`, added after it; that log was overwritten).

About the build: the heap limit is lowered to 6.5 GB because with the session's default the build process is killed by the kernel on this 16 GB machine. Only the local Node option differs; `next.config.ts` and the build script are untouched.

Screenshots stay local (`.agent/**/*.png` is ignored); `browser-pass.json` lists every check with its detail.

## Acceptance criteria

### AC1 — Scoring switch: PASS
- One switch «Оценивать в баллах» in the top card; a journal from a blank page has it off: `scoring.blank-off` (`04-builder-scoring-off.png`); from a ready template — off: `preset.scoring-off`.
- Off: no weight in the editor and in the structure rows — `scoring.off-no-weight`; no points of answers and options — `scoring.off-no-answer-points`; no «Итог, %» on the constructor's sheet — `scoring.off-no-total`; none on the journal page — `page.off-no-total-column` (`12-journal-no-total.png`); none in the fill dialog — `page.off-no-total-in-dialog` (`11-fill-dialog-no-total.png`); a record is saved and shown without a total — `page.off-record-without-total`. Print uses the same sheet component and the same `hasScore` flag as the page.
- On: weights and «Итог, %» are back and saved: `scoring.on-weight-and-total`, `scoring.on-saved` (`05-builder-scoring-on.png`).
- A journal stored before this release (no field) shows the total and the switch on: `page.legacy-total-column`, `builder.legacy-switch-on`; unit tests «оценка в баллах: журнал до настройки оценивается, как раньше; выключенная — выключена» and «Итог, % показывается, только когда оценка включена…».
- A copy keeps the setting of its source: `copy.same-structure-and-sheet`.
- From a checklist — on: `scoring.from-checklist-on` (the wizard opened from «Сделать журналом» of a checklist; the stored sheet has `scoring: true`, the switch is on, the sheet has «Итог, %»). From a file the wizard sets the same flag (`readFile` in `own-journal-entry.tsx`); the file path was read, not opened in the browser.
- Norms and violations with scoring off: the fridge template's norm and «comment outside the norm» are saved with scoring off (`preset.fridge-norm`, `preset.fridge-comment-outside-norm`); the violation logic itself is unchanged code of release 2.

### AC2 — Ready templates: PASS
- The first step offers the three templates: `wizard.presets-offered`, `wizard.presets-named` (`01-wizard-presets.png`).
- Choosing one fills the title, the sheet form and the frequency: `wizard.preset-fills-details` (`02-wizard-preset-details.png`).
- The created journal has the template's sections and criteria: `preset.fridge-structure`, `preset.sheet-columns`, `preset.cleaning`, `preset.receiving` (`03-builder-preset-fridge.png`); the fridge norm +2…+6 °C and the comment outside it: `preset.fridge-norm`, `preset.fridge-comment-outside-norm`.
- English: `english.presets-named`, `english.fridge-in-english`, `english.builder-texts` (`19-wizard-english.png`). Uzbek: the texts are in `uz.json` and the generated contract; unit test «слова каждого журнала есть в трёх словарях» checks that every word of every template exists in `ru.json`, `en.json` and `uz.json`, «каждый — корректная структура журнала с уникальными идентификаторами» — that every template is a valid journal definition. The Uzbek screen was not opened.

### AC3 — Columns on the sheet: PASS
- A click selects, a click on the selected column opens its title: `sheet.click-selects`, `sheet.second-click-renames` (`06-sheet-rename.png`); a double click on any column: `sheet.double-click-renames`.
- Enter saves, Esc cancels, an empty title is not saved, leaving the field saves: `sheet.enter-saves-title`, `sheet.esc-cancels`, `sheet.empty-not-saved`, `sheet.blur-saves-title`.
- «+» after the last column lists the types: `sheet.add-menu-types` (`07-sheet-add-menu.png`); choosing one adds the criterion to the end, selects it and opens its title with the focus in it: `sheet.add-opens-title`, `sheet.add-named-and-selected`, `sheet.add-saved` (`08-sheet-column-added.png`).
- Typing right after choosing a type loses no letter, eight additions in a row, Cyrillic and Latin: `sheet.rapid-typing-keeps-every-letter`, `sheet.rapid-typing-saved`.
- «По дням»: «Добавить критерий» under the last criterion: `days.add-under-last-criterion`, `days.add-criterion`, `days.saved` (`09-days-rename.png`).
- Phone: the list of types is a bottom sheet, the new column gets its title field: `phone.add-opens-title`, `phone.column-added` (`18-phone-add-sheet.png`).
- The journal page is unchanged: the sheet gets the rename field and «+» only through the new optional prop `columnEdit`, which only the constructor passes.

### AC4 — Undo and redo: PASS
- Keys: `history.ctrl-z-undoes`, `history.ctrl-shift-z-redoes`, `history.ctrl-y-redoes`, `history.cmd-z-undoes`; a Russian keyboard layout (the key reports «я»): `history.russian-layout`.
- Buttons, disabled when there is nothing to step to: `history.buttons-after-change`, `history.undo-button`, `history.redo-button`, `history.redo-available`.
- Typing without a pause is one step, a pause starts the next: `history.typing-typed`, `history.typing-one-step`, `history.typing-step-after-pause`, `history.typing-redo`.
- A new change after an undo drops the redo steps: `history.new-change-drops-redo`.
- The state after undo is saved: `history.undo-is-saved`, `history.state-saved`; the sheet form is a step: `history.form-undone`.
- Adding and removing a criterion are steps; an undone criterion is deselected: `history.undo-add-deselects`, `history.redo-add`, `history.undo-remove`.
- The title field of a column keeps its own Ctrl+Z: `history.rename-field-keeps-own-undo`.
- Limit of 100 steps, merging by field and time, redo dropped by a new change: unit tests of `own-journal-history.ts` (9 tests).
- Steps for frequency, objects, moving and the settings of a criterion or a section go through the same `change()` of the constructor as the steps opened in the browser; they were not each opened separately.

### AC5 — Copy: PASS
- «Сделать копию» on the journal page: `copy.button` (`13-journal-copy-button.png`); it opens the constructor of the new journal: `copy.opens-constructor` (`14-copy-in-constructor.png`).
- Same structure and sheet settings, title «… (копия)»: `copy.same-structure-and-sheet`; no records and no schedule: `copy.no-records-no-schedule`.
- Audit log `own_journal.create` with the source journal: `copy.audit`. Unknown source → 404: `copy.unknown-source-404`.
- Without the feature: 402 and the tariff dialog: `free.copy-402`, `free.copy-opens-paywall` (`20-free-copy-paywall.png`).
- «The objects of the source within the person's area»: the demo company has no objects, so this branch was read (`POST /api/journals/own`, mode `journal`, `resolveOwnJournalPoints`), not exercised.

### AC6 — Archive: PASS
- No «Архив» while nothing is archived: `archive.hidden-when-empty`; after archiving a manager sees the section and the row with the number of records: `archive.archived`, `archive.section-for-manager`, `archive.row` (`15-list-archive.png`, dark `16-list-archive-dark.png`).
- An employee without `journals.manage` sees no archive: `archive.employee-sees-none`.
- «Вернуть» restores the journal with its records: `archive.restore`, `archive.records-back`; audit `own_journal.restore`: `archive.restore-audit`; a journal that is not archived → 404: `archive.restore-not-archived-404`.
- Without the feature: 402, the button is marked and opens the tariff dialog: `free.restore-402`, `free.restore-marked`, `free.restore-opens-paywall` (`21-free-archive.png`).
- The area rule (a journal kept on other objects too is not restored by an object manager): the same `ownJournalWhollyMine` now used by archiving; the demo company has no objects, read, not exercised. The schedule of an archived journal is not deleted by archiving, so it returns with the journal; not opened separately in the browser.

### AC7 — Texts and look: PASS
- New texts are in `ru.json`, `en.json`, `uz.json`; `message-contract.d.ts` regenerated (`npm run i18n:types`), `npm run typecheck` passes on it.
- Palette groups while scoring is off are «Ответы» / «Дополнительно», not «С оценкой / Без оценки»: `scoring.off-palette-groups`.
- Design rules: `one-accent.test.ts`, `borderless.test.ts`, `neutral-palette.test.ts` pass (`raw/unit-tests.log`).
- Both themes checked by eye: `10-builder-dark.png`, `16-list-archive-dark.png`; phone: `17-phone-builder-top.png`, `18-phone-add-sheet.png`.
- No console errors on the pages of the pass: `history.console-quiet`, `console.clean`.

### AC8 — Proof: PASS
- Type check, gate in full mode, unit tests, build and the browser path: the table above.
- Squash-merge to `master` through a green PR: [djdes/hassr-online#452](https://github.com/djdes/HASSR-Online/pull/452), `mergeable_state: clean` (pull-request workflows of the repository are path-filtered and none matches these files, so the PR had no check runs; the gate ran in the deploy workflow), merged 2026-12-08T06:30:59Z as `2624d57adb74f176cbc60a4c4332aae74babeb6e`.
- Deploy: run `48002874042` «Deploy to production» for that commit finished with `success` at 2026-12-08T06:42:44Z (jobs `Upload tarball`, `deploy`, `Type-check & Targeted tests`, `Full Tests 1/4…4/4` — all `success`).
- Production after the deploy (2026-12-08T06:51Z): `https://wesetup.ru/` → 200, `/api/journals/own` → 401 without a session, `/journals/own` → 307 to the login page, `POST /api/journals/own/x/restore` (the new route) → 401 without a session.
- Deploy note: no schema change, no new environment variable.

## Found and fixed during verification
- After an undo that returned the constructor to the state already saved, the status stayed «Есть изменения» forever; a change made while a save was in flight was not sent again. The autosave effect now resets the status and resends.
- «+» was outside the visible part of a wide sheet; its cell now sticks to the right edge of the sheet's scroll area.
- After choosing a type the title field of the new column did not keep the focus: the closing menu returned it to its own button. The menu no longer takes the focus back here (`returnFocus={false}`, a new optional prop of the shared `ResponsiveMenu`, default unchanged), and for the first second the field takes the focus back if something else grabs it.
- Fast typing right after choosing a type could lose the first letter (the field re-selected its text when it took the focus back). Text already typed is no longer selected; a letter pressed while the focus is still elsewhere goes to the field. Covered by `sheet.rapid-typing-keeps-every-letter`.
- Dark theme: the hover of a column head used a colour class the dark theme does not map (a light block with unreadable text). It now uses a mapped one.
- The fill of the selected column head never showed: it stood next to the grey head fill on the same element and lost to it. It now replaces the grey fill. The head's padding was doubled in the constructor (the cell and its button both had it), so hover covered only the middle of the cell; the cell no longer pads, hover and the click cover the whole cell, and criteria in «По дням» are left-aligned as on the journal page.
- A check waited for the text of a just-opened «Архив» before the browser had laid it out; the script now waits for the row to be visible. Not a defect of the page.

## Seen during verification, not part of this change
- A menu button pressed again within about 130 ms after choosing an item (while the menu is still fading out) opens the menu and closes it at once. This is how the menu primitive behaves everywhere on the site; a person cannot press that fast. The first production run of the stress check hit it (it pressed «+» right after typing a title with no delay); no letter was lost. The check now waits for the previous menu to disappear before pressing «+».
- After a save through `/api/journals/…` a small green check appears for 1.5 s at the corner of the cell touched last (`08-sheet-column-added.png`). This is the product's «saved» mark (`src/components/motion/motion-presence.ts`).
- `next dev` logs a development-only React warning («Encountered a script tag…») during the login transition. It is absent from the production build; the console check ignores that text.
