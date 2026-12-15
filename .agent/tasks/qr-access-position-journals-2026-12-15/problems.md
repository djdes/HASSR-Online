# Problems — fresh whole-branch review

Verifier: a fresh reviewer on the whole branch (most capable model, own context). Verdict «With fixes»: two Critical findings, two Minor, and a list of choices it declined to judge (each ruled in the ledger, `.superpowers/sdd/plan/progress.md`, lines `Final:`). Both Critical findings were confirmed against the code before any change, then fixed test-first.

## P1 (Critical, AC9) — a new position took hygiene and med-book work away from everyone else

**What happens.** A new position gets hygiene and med books ticked. Several readers take «the positions that have this journal» and keep only their people. Only `getEligibleEmployees` and `getEligibleEmployeesForJournal` had the exception for people of never-configured positions. The other readers did not:

- `loadLegacyEligibleEmployees` (`journal-automation-staff.ts`) decides the rows of a new hygiene or med-book document. It is used by the document seeder, automatic journal creation, «Пересоздать документы», «Назначить на сегодня», the automation cron and «Закрыть день».
- The TasksFlow «раздать на сегодня» route drops document rows and fan-out candidates whose position is not ticked.
- `loadSlotRoster` (`journal-responsibles-cascade.ts`) auto-picks the responsible person for an empty slot.

After the first new position (for example from «Добавить сотрудника»), the next hygiene document would list only that position's people. Everyone else would drop out of the hygiene log and its tasks.

**Fix.** One rule now drives every reader that picks people by a journal's positions:
- `positionJournalUserWhere` is the database form; `mayTakeJournalTask` is the in-memory form for TasksFlow. Both live in `position-journals.ts`.
- They match the existing `keepsDefaultJournalTasks`: for hygiene and med books, unmigrated people with no position or an unconfigured position stay eligible.
- It is used in `loadLegacyEligibleEmployees`, `loadSlotRoster`, `getEligibleEmployeesForJournal` (which had the same rule inline) and the TasksFlow route (rows and fan-out). The route now loads `journalAccessMigrated`.
- In `loadLegacyEligibleEmployees` the exception sits inside `AND`, so it cannot overwrite the point filter's `OR`.

**Proof.**
- `journal-routing.test.ts`:
  - «loadLegacyEligibleEmployees: гигиена / медкнижки» RED (only the new position's person) → GREEN;
  - «loadSlotRoster: гигиена» RED → GREEN;
  - cleaning still narrows;
  - the point guard is mutation-checked.
- `position-journals.test.ts`: «раздача задач…» and the TasksFlow wiring test, RED → GREEN.
- Live on the local Postgres (`raw/live-fix-check.log`):
  - hygiene and med books: all four readers list the «Повар» people plus the unconfigured «Официант» and the people with no position;
  - cleaning: only «Повар».

## P2 (Critical, AC5/AC6) — «Выбрать все» in the position window could not be saved

**What happens.** The position window listed every journal of `JOURNAL_ACCESS_CATALOG`, and `/api/positions*` accepted the same codes. That catalog includes «Конструктор чек-листов» (`custom_checklists`), which has no `JournalTemplate`, and position rows reference a template.
- «Выбрать все» and «Как у управляющего» tick it.
- Editing then failed with 400 «Журналы не найдены: custom_checklists».
- Creating returned 200 but stored no journals, so the position's people kept seeing every journal.
- Separately, every position save or move deleted the person's own checklist-builder grant.

**Fix.**
- `positionJournalOptions` / `POSITION_JOURNAL_CODES` (`journal-access-catalog.ts`): the window list and the accepted codes are the journals that have a template, minus the ones the org disabled. Both pages and both routes use them.
- `createJobPosition` checks explicitly picked journals before creating anything and refuses with `journals-missing`; `POST /api/positions` answers 400. Defaults without a template still leave the position unconfigured, so the add-employee flow and the timesheet import never break.
- Position saves and moves keep the per-person checklist-builder grant:
  - a granted row stays as it was;
  - a person who saw all journals keeps it as a full grant, otherwise they would silently stop running their assigned checklists.

**Proof.**
- `position-journal-options.test.ts`: «Выбрать все» on create and edit, the checklist builder not offered and refused, a journal without a template refused before creating. Four RED → GREEN; two pin existing behaviour.
- `position-journals.server.test.ts`: «конструктор чек-листов…», three RED → GREEN.
- Live (`raw/live-fix-check.log`, inside a rolled-back transaction):
  - 46 journals in the window;
  - create stores 46 rows;
  - edit saves;
  - the no-template journal is refused and no position is created.

## Minor (deferred, not changed)

- `QR_SIGNER_WHERE` in `journal-roster.ts` is exported but used only by a test.
- `/api/qr-fill/pass`, remember-only path: it sets the «remember me» cookie for a QR-off employee. This is harmless because every list and save re-checks QR access.

## Re-verification

- `npm run typecheck`: exit 0 (`raw/typecheck-fix.log`).
- Full suite: `test:changed` escalated to the full run because the branch changes `prisma/schema.prisma`. pass=9442, fail=0 (`raw/test-gate-fix.log`).
- eslint on the 16 files changed by the fixes: 0 errors. The 3 warnings are in the TasksFlow route and are pre-existing on master (`raw/eslint-fix.log`).
