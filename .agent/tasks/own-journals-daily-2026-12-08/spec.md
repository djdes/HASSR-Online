# Own journals in the daily routine (release 1 of 4)

Task: `own-journals-daily-2026-12-08`. Frozen before implementation.
Owner's request (2026-12-08): «Иди в своём порядке, делай всё» — after the list of improvements for «Свои журналы». This is the first of four releases; the others get their own task folders.

## Why

An own journal is built once and then forgotten: its periodicity is a line of text on the sheet, nothing shows that today's record is missing, nobody is reminded, and a violation in a record reaches nobody. Standard journals remind about themselves; own journals must too.

## Approach

A schedule of an own journal is a `ChecklistAssignment` whose template is the journal (`ChecklistTemplate.kind = "journal"`). The checklist assignments already have: who (object / position / person), how often (daily / weekly / monthly), the due time, the period status (pending / done / overdue / off), the hourly Telegram reminder and the "report to" person. Nothing new in the database.

Rejected: a separate schedule model (duplicates the period and reminder logic); a schedule inside `sheet` JSON (no reminder bookkeeping, no per-object rows).

## Acceptance criteria

- AC1 — Schedule API. `POST`/`PATCH /api/checklists/assignments` accept a journal template: the organization needs the `ownJournals` feature (else `402 billing_feature_locked`), the journal must be in the manager's area, frequency `once` is refused for a journal (400). Checklist screens are unchanged: the assignments list and page, «Назначено вам» on the checklists page and «Мониторинг» count checklist assignments only.
- AC2 — Schedule on the journal page. A block «Расписание»: one row per schedule (who · how often · until what time · today's status), with add / change / pause / delete for a person with `admin.full`, through the assignment dialog in journal mode (no template step, no «Один раз», journal wording, the fourth step is «Кому сообщать о нарушениях»). Without a schedule the manager sees a one-line prompt with the button. People without `admin.full` see the rows without controls.
- AC3 — A record counts. Starting a record attaches the schedule on the server: the person's own pending or overdue schedule of this journal for today; for a manager who is not a recipient — a pending or overdue schedule of their area. A resumed draft without a schedule gets it too. After the record is saved the schedule's period is `done`.
- AC4 — «Сегодня». (a) The journal page shows today's status for the viewer: waiting until HH:MM, overdue, or filled. (b) The card of the journal in `/journals/own` shows the same status. (c) The dashboard shows a card «Свои журналы сегодня» with «N из M» and a row per scheduled journal (status, link that opens filling); it is absent when nothing is scheduled today for the viewer, and a failure to load it hides the card without breaking the page. An employee sees their own schedules, a manager — the schedules of their area.
- AC5 — Reminder. The hourly cron `/api/cron/checklist-reminders` sends a journal reminder with journal wording and the button «Открыть журнал» leading to `/journals/own/<id>?fill=1`; organizations without the `ownJournals` feature get no journal reminders. `?fill=1` on the journal page opens the fill dialog.
- AC6 — Violation notice. When a journal record is saved with at least one violation, a Telegram message goes to the schedule's «кому сообщать» person; when it is not set or the record has no schedule — to the managers of the record's area who have Telegram. The author is skipped. The message names the journal, the author and up to five violated criteria with their values, and has the button «Открыть журнал». One message per record and person (dedupe key); a failed send never fails the save. The checklist «Проверка завершена» message is not sent for journal records.
- AC7 — Periodicity on the sheet. When the journal has no periodicity text of its own, the sheet header and the list card show the schedule in words («Каждый день до 10:00»).
- AC8 — Texts and look. Every new text is in `ru.json`, `en.json`, `uz.json` (`npm run i18n:types`); design rules hold (one accent, no box borders, both themes); the block fits a 390 px screen.
- AC9 — Proof. `npm run typecheck` and `npm run test:gate` pass; pure logic (schedule pick, status of a journal for a viewer, schedule wording, violation notice) has unit tests; the path «set a schedule → status waiting → fill → status filled → violation notice composed → reminder planned (dry run)» is exercised in a browser against the local database; evidence and a fresh verification are recorded; squash-merge to `master` through a green PR. Deploy note: no schema change.

## Not in scope

A per-journal list of who may fill (release 4), filling on the sheet (release 2), changes to the constructor (release 3), status dots on «Журналы объектов», own journals inside the «N/M» compliance counter of standard journals and in «Мониторинг», TasksFlow tasks.

## Implementation outline

1. `src/lib/own-journal-schedule.ts` (pure, tested): `pickScheduleForRecord`, `journalTodayStatus`, `scheduleSummary` (words for the sheet), `ownJournalReminderMessage`, `ownJournalViolationNotice`.
2. `src/lib/own-journal-schedule.server.ts`: rows of a journal with state, today's statuses for a viewer (list, dashboard), `notifyOwnJournalViolation`.
3. `checklist-assignments.server.ts` / `.api.ts`: kind filter (default checklist) in `listAssignmentRows` and `assignedToUser`; `validateAssignmentRefs` accepts a journal.
4. `api/checklists/inspections` (start: attach the schedule; complete: violation notice), cron (journal wording, link, feature check).
5. UI: dialog journal mode, block on the journal page, status on the list card, dashboard card, `?fill=1`.
6. i18n ×3, browser pass, evidence.
