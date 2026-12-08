# Evidence — own journals in the daily routine (release 1 of 4)

Task: `own-journals-daily-2026-12-08`. Spec: `spec.md` (frozen before implementation, AC1–AC9).
Code under test: branch `claude/stoic-johnson-3xk7d9` on top of `origin/master` `674aae799`.
Checked at: 2026-12-08T03:38Z.

## Commands rerun on the current code

| Check | Command | Result | Artifact |
|---|---|---|---|
| Types | `npm run typecheck` | no errors, exit 0 | `raw/typecheck.log` |
| Tests (gate) | `npm run test:gate` — targeted mode: 23 changed code files, no core file, no schema change | 79 test files, pass 362, fail 0, exit 0 | `raw/test-gate.log` |
| Unit tests of the feature and its neighbours | `node --import tsx --test` over 9 files (schedule logic, violation notifier, checklist assignments, reminder cron auth, monitoring, design rules) | pass 51, fail 0 | `raw/unit-tests.log` |
| Lint | `npx eslint` over every changed and new `src` file | no errors, no warnings | — |
| Production build | `NEXT_DIST_DIR=.next-verify npm run build` | built, exit 0 | `raw/build.log` |
| Browser | `CRON_SECRET=local-pass node .agent/tasks/own-journals-daily-2026-12-08/raw/browser-pass.cjs` against the production build (`next start` on `.next-verify`) and a local PostgreSQL with the demo company | 58 of 58 checks pass | `raw/browser-pass.json`, `raw/browser-pass.log`, screenshots `raw/*.png` |

The same browser script passed 58 of 58 against `next dev` before the build. Screenshots stay local (`.agent/**/*.png` is ignored); `browser-pass.json` lists every check with its detail.

Telegram is not configured in the local environment. Every message the code composes is written to `TelegramLog` with «bot not configured»; the checks read that row (chat, person, kind, dedupe key, text). The texts are saved as `raw/telegram-reminder.txt` and `raw/telegram-violation.txt`. A real delivery to Telegram was not exercised.

## Acceptance criteria

### AC1 — Schedule API: PASS
- A journal is accepted as the template of an assignment: `schedule.saved` (through the dialog), `api.schedule-created` (direct `POST`).
- Feature lock: `free.schedule-402` — `402 billing_feature_locked` on the free tariff (`validateAssignmentRefs` in `src/lib/checklist-assignments.api.ts`).
- `once` refused: `api.once-refused` — 400 «Журнал заполняют по расписанию…».
- Area: a journal outside the manager's objects answers 404, a building outside the journal's objects 400 (same function; the demo company has no objects, so this branch is covered by reading, not by a browser check).
- Checklist screens unchanged: `checklists.api-has-no-journal`, `checklists.page-has-no-journal`; `listAssignmentRows` and `assignedToUser` filter `kind = "checklist"` by default (`src/lib/checklist-assignments.server.ts`), «Мониторинг» calls `listAssignmentRows` without a kind; their tests (`checklist-assignments.server.test.ts`, `monitoring.test.ts`) pass.

### AC2 — Schedule on the journal page: PASS
- Empty state with one prompt and button: `schedule.block-empty` (`01-journal-no-schedule.png`).
- Dialog in journal mode: `dialog.no-template-step`, `dialog.no-once`, `dialog.steps-renumbered` (1–4), `dialog.journal-title`, `dialog.live-hint` (`02`, `03` screenshots); the third step is «Кому сообщать о нарушениях».
- Row: who · how often · until what time · status — `schedule.row`.
- Change, pause, resume, delete: `dialog.edit-keeps-values`, `schedule.edit`, `schedule.pause`, `schedule.resume`, `schedule.remove-keeps-records` (the record stays after the schedule is deleted).
- A person without `admin.full` sees the row without controls: `cook.sees-schedule-read-only`.

### AC3 — A record counts: PASS
- Own pending schedule: `record.attached-to-schedule` — the cook's record carries the schedule id; the period becomes done (`cook.strip-done`, `owner.journal-done`).
- Manager who is not a recipient, schedule of their area, and a resumed draft: `draft.without-schedule` (draft started before the schedule has none), `draft.resumed-gets-schedule` (the same draft gets it when resumed).
- A client cannot pick the schedule for a journal: `api.client-assignment-refused` (404).
- Choice rule is a pure function with tests: `pickScheduleForRecord` in `src/lib/own-journal-schedule.test.ts`.

### AC4 — «Сегодня»: PASS
- Journal page: `today.no-strip-without-schedule`, `today.strip-pending`, `today.strip-overdue`, done — `cook.strip-done` / `owner.journal-done` (`04`, `10`, `13` screenshots).
- List card: `list.card-today`, `list.card-done` (`05`, `11`, `15`).
- Dashboard card: `dashboard.card` («0 из 1»), `dashboard.link-opens-fill`, `dashboard.all-done` («Все заполнены»), `dashboard.overdue-first` («1 из 2», overdue above done) (`06`, `12`, `14`).
- Absent when nothing is scheduled or the feature is off: `free.no-dashboard-card`; a failed load hides the card (`.catch(() => [])` in `src/app/(dashboard)/dashboard/page.tsx`).
- Employee sees their own schedule: `cook.strip-pending`; manager sees the area: the owner is not a recipient of the first schedule and sees its status.
- Status rule is a pure function with tests: `journalTodayStatus`.

### AC5 — Reminder: PASS
- Planned for the journal with journal data: `reminder.dry-run` (`kind: "journal"`, due time, recipient with Telegram).
- Composed with journal wording: `reminder.composed` — «📒 Журнал: …», `raw/telegram-reminder.txt`; delivery kind `own_journal_reminder`. The button «Открыть журнал» leads to `ownJournalPath(id, true)` = `/journals/own/<id>?fill=1` (`src/app/api/cron/checklist-reminders/route.ts`).
- Once per period: `reminder.once-per-period`; nothing after the record: `reminder.none-after-done`.
- No reminders without the feature: `free.no-reminders`; back on a paid tariff: `paid.reminders-back`.
- The cron still needs its secret: `reminder.cron-needs-secret` (401).
- `?fill=1` opens the fill dialog and leaves the address clean: `fill.opens-from-link`.

### AC6 — Violation notice: PASS
- Composed for the «кому сообщать» person with the journal, the author and both violated criteria: `violation.notice-composed` (`raw/telegram-violation.txt`), dedupe key `own-journal-violation:<record>:<person>`.
- The checklist message «Проверка завершена» is not sent for a journal record: `violation.no-checklist-notice`.
- Fallback to the managers of the area, skipping the author, at most five criteria, one message per person, no message without violations: `ownJournalViolationNotice` tests in `src/lib/own-journal-schedule.test.ts`.
- Sender: button, delivery kind, dedupe key, fallback, missing record, a failed or refused delivery is counted and not thrown — `src/lib/own-journal-schedule.server.test.ts`. The route calls it in `after()` inside `try/catch` (`src/app/api/checklists/inspections/[id]/route.ts`), so a failed send cannot fail the save.

### AC7 — Periodicity on the sheet: PASS
- Sheet header and page caption take the schedule in words when the journal has no text of its own: `sheet.frequency-from-schedule` («Каждый день до HH:MM»); list card: `list.card-today` detail.
- Wording rule with tests: `scheduleSummary`.

### AC8 — Texts and look: PASS
- 44 keys of `ownJournals.schedule` in each of `ru.json`, `en.json`, `uz.json`; `message-contract.d.ts` regenerated; the translation tests in the gate pass.
- Design rules: `src/app/one-accent.test.ts`, `src/app/borderless.test.ts`, `src/app/neutral-palette.test.ts` pass. The page keeps one primary button: the strip's action and the empty-state button are soft.
- Dark theme: `dark.theme-on`, screenshots `16`–`20`.
- 390 px: `mobile.journal-fits`, `mobile.dialog-fits`, `mobile.dashboard-fits`, `mobile.list-fits` (`21`–`24`).
- No console errors on the pages of the pass: `console.clean`.

### AC9 — Proof: PASS
- Type check, gate, unit tests, build and the browser pass: the table above.
- Squash-merge to `master` through a green PR: [djdes/hassr-online#450](https://github.com/djdes/HASSR-Online/pull/450) merged 2026-12-08T03:43Z as `7a999e33b`; the run «Deploy to production» `47980996919` for that commit ended with `success` (recorded on 2026-12-08 from `gh api`, after the merge).
- Deploy note: no schema change, no new environment variable. The existing hourly cron `/api/cron/checklist-reminders` starts sending journal reminders.

## Found and fixed during verification
- Dark theme: the strip «сегодня» and the green status used colours without dark values (the overdue strip stayed light pink). Switched to the status colours the theme already maps (`#fff4f2`/`#a13a32`, `#ecfdf5`/`#136b2a`, `#eef1ff`/`#3848c7`); screenshot `16-journal-overdue-dark.png`.
- Two primary buttons on one page (toolbar «Заполнить» plus the strip's «Заполнить», and «Настроить расписание» in the empty state). The strip's action is now a text button, the empty-state button is soft.
- The delete confirmation used its own red button; it now uses the shared `CL_BUTTON_DANGER`.

## Seen during verification, not part of this change
- The login page logs a development-only React warning («Encountered a script tag…») under `next dev`. It is not touched by this branch and is absent from the production build; the console check ignores the login page.

## Known limits (not in the spec)
- A record of a person who is not a recipient and has no `admin.full` does not close anyone's schedule.
- The violation notice and the reminder are Telegram only; a person without Telegram gets nothing (the dialog warns about it).
- Own journals are still outside the «N/M» compliance counter, «Мониторинг» and TasksFlow.
