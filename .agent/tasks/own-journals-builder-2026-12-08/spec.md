# Own journals: a simpler constructor (release 3 of 4)

Task: `own-journals-builder-2026-12-08`. Frozen before implementation.
Owner's request (2026-12-08): «Иди в своём порядке, делай всё» — the third group of the approved list: «конструктор проще: оценка выключена по умолчанию, один переключатель „Оценивать в баллах“; готовые шаблоны в мастере („Температура холодильников“, „Уборка“, „Приёмка“); добавить и переименовать столбец прямо на листе; полноценный Ctrl+Z; копия журнала; возврат из архива».

## Why

Most journals are plain logs: a temperature, a mark, a signature. The constructor meets a person with weights and «Итог, %» they did not ask for, with an empty page instead of the three logs every kitchen keeps, and with one way to change a column: find it in the structure. A wrong move is undone only for a deleted criterion, a similar journal is built from scratch, an archived journal is gone for good.

## Approach

- Scoring becomes a setting of the sheet (`sheet.scoring`, JSON, no schema change). New journals from a blank page or a ready template are created with it off. A stored sheet without the field keeps today's behaviour, so journals made before this release do not change.
- Ready templates are definitions built on the client in the person's language and sent through the existing start mode `definition`.
- The live sheet of the constructor gets two actions: rename a column in its header, add a column with «+».
- The constructor keeps a history of its state (title, frequency, sheet form, scoring, objects, structure) and steps through it with Ctrl+Z / Ctrl+Shift+Z and two buttons.
- A copy is one more start mode of `POST /api/journals/own` (`journal`). Restore is `POST /api/journals/own/[id]/restore`.

Rejected: removing weights from the data when scoring is off (turning it on again would lose them); templates stored on the server (three fixed structures do not need a table, and their words must follow the person's language); a history kept between visits (a second source of truth next to the saved journal).

## Acceptance criteria

- AC1 — Scoring switch. The constructor has one switch «Оценивать в баллах». Off: no weight in the criterion editor and in the structure rows, no points of options, no «Итог, %» on the sheet (constructor, journal page, print) and no total in the fill dialog; norms and violations work as before. On: weights and points are back as they were, «Итог, %» is on the sheet when there is something to count. A journal created from a blank page or a ready template has the switch off; from a checklist or a file — on; a copy — as its source. A journal saved before this release (no field) behaves as before and shows the switch on.
- AC2 — Ready templates. The first step of the wizard offers «Температура холодильников», «Уборка», «Приёмка». Choosing one opens the second step with the title, the sheet form and the frequency filled in; the created journal has the template's sections and criteria in the person's language (the fridge log has the norm +2…+6 °C and asks a comment outside it). The templates are available in Russian, English and Uzbek.
- AC3 — Columns on the sheet. In the constructor's live sheet: a click on a column that is already selected (or a double click on any column) turns its title into a field; Enter or leaving the field saves, Esc cancels, an empty title is not saved. «+» after the last column («Строками») or under the last criterion («По дням») opens the list of types; choosing one adds a criterion to the end of the last section, selects it and opens its title for typing. The journal page (not the constructor) is unchanged.
- AC4 — Undo and redo. Ctrl+Z (⌘Z) undoes, Ctrl+Shift+Z and Ctrl+Y (⌘⇧Z) redo; two buttons in the top card do the same and are disabled when there is nothing to step to. Every change of the constructor is a step: title, frequency, sheet form, scoring, objects, adding, removing, moving, renaming, retyping and the settings of a criterion or a section. Typing in one field without a pause longer than a second is one step. A new change after an undo drops the redo steps. The state after undo or redo is saved like any other change. A selected criterion that no longer exists is deselected. The history lives while the constructor is open (up to 100 steps).
- AC5 — Copy. A person who manages journals has «Сделать копию» on the journal page. It creates a journal with the same structure and sheet settings, the title «… (копия)», the objects of the source within the person's area, without records and without a schedule, and opens its constructor. Without the feature → 402 and the tariff dialog. Audit log `own_journal.create` with the source journal.
- AC6 — Archive. On the list of own journals a person who manages journals sees «Архив» with the archived journals of their area. «Вернуть» restores a journal with its records and schedule: `POST /api/journals/own/[id]/restore` — needs the feature (402 → tariff dialog), follows the same area rule as archiving (a journal kept on other objects too is not restored by an object manager), 404 for a journal that is not archived or not in the area. Audit log `own_journal.restore`. An employee without `journals.manage` does not see the archive.
- AC7 — Texts and look. Every new text in `ru.json`, `en.json`, `uz.json` (`npm run i18n:types`); one accent, no box borders beyond the grid, both themes; the palette groups are not called «С оценкой / Без оценки» while scoring is off.
- AC8 — Proof. `npm run typecheck` and `npm run test:gate` pass; pure logic (history steps and merging, ready templates are valid journal definitions, scoring visibility) has unit tests; in a browser against the local database: blank journal → no «Итог, %», switch on → it appears; a ready template → journal with its criteria; rename and add a column on the sheet; undo and redo with keys and buttons, saved state after undo; copy; archive → restore; free tariff. Evidence and a fresh verification are recorded; squash-merge to `master` through a green PR. Deploy note: no schema change, no new environment variable.

## Not in scope

History between visits; undo of archiving or of saved records; editing columns on the journal page; a template library managed by the organization; copying records or a schedule; export (release 4).

## Implementation outline

1. `src/lib/own-journals.ts`: `sheet.scoring` (optional boolean), `ownJournalScoring(sheet)`; `src/lib/own-journal-sheet.ts`: `ownJournalShowsScore(sheet, definition)`.
2. `src/lib/own-journal-history.ts` (pure, tested): `historyStart`, `historyPush` (merging by the changed field and time), `historyUndo`, `historyRedo`, `historyTag`.
3. `src/lib/own-journal-presets.ts` (pure, tested): `OWN_JOURNAL_PRESETS`, `ownJournalPreset(key, uid, words)`.
4. API: `POST /api/journals/own` — start mode `journal`, `sheet.scoring`; `PATCH /api/journals/own/[id]` — `sheet.scoring`; `POST /api/journals/own/[id]/restore`; `listArchivedOwnJournals`.
5. UI: wizard (templates), constructor (switch, history, keys, buttons), sheet (rename, «+»), criterion editor (no weight when off), fill dialog and journal page (score by the setting, «Сделать копию»), list («Архив»).
6. i18n ×3, browser pass, evidence.
