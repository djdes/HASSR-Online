# Own journals: filling on the sheet (release 2 of 4)

Task: `own-journals-inline-2026-12-08`. Frozen before implementation.
Owner's request (2026-12-08): «Иди в своём порядке, делай всё» — the second group of the approved list: «заполнять прямо на листе: пустая строка внизу листа или сегодняшняя клетка, Tab между столбцами, Enter сохраняет; окно остаётся для фото, комментария и сложной логики; кнопка „как в прошлый раз“; редактирование сохранённой записи с отметкой „исправлено, кем, когда“».

## Why

A record is one line of the sheet, but to add it a person opens a dialog, scrolls a form and closes it — every time, for the same five numbers. A mistake in a saved record cannot be fixed: a manager deletes the record and it is filled again, the original time is lost.

## Approach

- The sheet gets an entry line: on «Записи строками» the first empty row, on «По дням» today's column. Controls are plain inputs for the criterion types that fit a cell. Saving goes through the same server path as the dialog (start or resume the person's draft, complete it), so validation, the schedule of release 1, the violation notice and the audit log are the same.
- What a cell cannot take (photo, signature, several choices, date and time, a comment or evidence the logic asks for) is done in the dialog, opened with what was already typed.
- A saved record is corrected in the same dialog. The record keeps its time and author; three new nullable columns on `ChecklistInspection` say who corrected it and when; the audit log keeps what changed.

Rejected: a separate «quick record» endpoint (a second copy of the completion rules); editing cells of a saved row in place (no room for the comment or photo the logic may ask for after the change); a corrections table (the audit log already keeps every change, the sheet needs only the last one).

## Acceptance criteria

- AC1 — Entry row («Записи строками»). On the current month, for a person who may fill, on an account with the feature, the first empty row of the sheet is an entry row: number, text, yes/no, checkbox, scale and single choice have a control in their cell; other types have a button that opens the dialog. Tab goes through the cells left to right, Enter in any cell saves, the row has a save button. After saving, the record is a row of the sheet, the entry row is empty again and the focus is in its first cell. A value that breaks the norm is tinted before saving. A criterion hidden by a condition has no control until the condition holds. On paper the entry row prints as an empty line. Below 640 px the row is a plain empty line (a phone fills through the dialog).
- AC2 — Entry column («По дням»). While today has no record, today's column is an entry column with the same controls, one per criterion; Tab goes down, Enter saves. When today has a record the column shows it, as before.
- AC3 — Same rules as the dialog. An empty required criterion is marked in its cell and nothing is saved. When the answers need a comment, a photo or other evidence, or a required criterion has no cell control, the dialog opens with the typed answers and a line that says why. A server refusal is shown, nothing is lost from the row. On the free tariff the tariff dialog opens.
- AC4 — «Как в прошлый раз». A button on the entry line and in the dialog fills the answers of the latest record of this journal in the person's area: number, text, yes/no, checkbox, scale, choice, several choices — only for criteria that still exist with the same type (and whose options still exist). Photos, signatures, date and time, comments and evidence are never copied. The button is absent when there is no earlier record. Nothing is saved until the person saves.
- AC5 — Correcting a record. `PATCH /api/journals/own/[id]/records/[recordId]`: a person with `journals.manage` — any record of their area; the author — their own record on the day it was made (organization time zone). The dialog opens with the record's answers and evidence; saving validates like a new record against the record's own structure snapshot, keeps `completedAt` and the author, recomputes the result, sets `editedAt`, `editedById`, `editedByName`. Stale `updatedAt` → 409. Without the feature → 402. Audit log `own_journal.record_edit` lists the changed criteria (before → after, as shown on the sheet). A correction that leaves a violation sends the violation notice of release 1 (its dedupe keeps one message per record and person). Files can be added to a record being corrected by the same people.
- AC6 — The mark. A corrected record is marked on the sheet: «испр.» in the row (rows) and a printed line under the table «Исправления: № 3 — Иванов И. И., 08.12 14:05» (rows: by record number; days: by day). The list «Записи месяца» shows it too.
- AC7 — Texts and look. Every new text in `ru.json`, `en.json`, `uz.json` (`npm run i18n:types`); one accent, no box borders beyond the grid, both themes; the sheet with the entry line does not get wider than without it.
- AC8 — Proof. `npm run typecheck` and `npm run test:gate` pass (full mode: the schema changes); pure logic (cell control of a criterion, parsing a typed value, what to do on save, «как в прошлый раз», who may correct, changed criteria) has unit tests; in a browser against the local database: type a row with Tab and Enter → record on the sheet; a value that needs a comment → dialog with the typed answers → saved; «как в прошлый раз»; entry column on «По дням»; correct a record → mark, original time kept, audit row; the author cannot correct yesterday's record; free tariff. Evidence and a fresh verification are recorded; squash-merge to `master` through a green PR. Deploy note: three nullable columns on `ChecklistInspection`, applied by `scripts/apply-safe-schema.cjs`.

## Not in scope

Several entry rows at once, editing in the cells of a saved row, a visible history of corrections (the audit log keeps it), offline entry, changes to the constructor (release 3), export (release 4).

## Implementation outline

1. `prisma/schema.prisma`: `ChecklistInspection.editedAt`, `editedById`, `editedByName` (nullable).
2. `src/lib/own-journal-inline.ts` (pure, tested): `inlineControl`, `parseInlineValue`, `inlinePlan`, `repeatAnswers`, `canCorrectRecord`, `changedAnswers`.
3. `src/lib/own-journal-sheet.ts`: a row carries `edited` (who, when).
4. API: `PATCH …/records/[recordId]`; attachments route accepts a completed journal record from a person who may correct it; the journal page passes the definition, the repeat answers and per-row «may correct».
5. UI: entry controls in `own-journal-sheet.tsx` (row and today's column), `own-journal-inline-entry.tsx` (state, keyboard, save), dialog: initial answers, reason line, «как в прошлый раз», correction mode; marks.
6. i18n ×3, browser pass, evidence.
