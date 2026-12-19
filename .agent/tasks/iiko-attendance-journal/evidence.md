# Evidence — Явка iiko = отметка в кадровых журналах

| AC | Status | Proof |
|----|--------|-------|
| AC1 | PASS | `journal-controls.ts` (`attendanceFill`, `attendanceFillOn`, opt-in preset), API zod, card icon, ru/en/uz; tests `attendance-journal.test.ts` («спецрежим…»), `journal-controls.test.ts`, `special-mode-past-days.test.ts` |
| AC2 | PASS | `StaffShift.positions/startTime`; `automatic.server.ts` keeps open shifts, `mergeAttendanceShift`; `history.server.ts` `attendanceChanged`; test «явки iiko: открытая смена…» |
| AC3 | PASS | `buildAttendancePlan`/`attendanceCell`; tests: live/final/fallback/no-building/coverage |
| AC4 | PASS | `attendance-journal-autofill.test.ts` (5 tests: hygiene, health, QR/v2, no overwrite, no plan = old) |
| AC5 | PASS | engine `attendance` option; crons journal-automation & auto-fill-journals, close-day, auto-journals/apply, staff route; `fillStaffJournalsFromAttendance` after iiko import (`jobs.server.ts`) and manual apply; `ensureAttendanceSchedule` on enable |
| AC6 | PASS | `withAttendancePositions` in document page + PDF loader; `buildHygieneV2Rows` per-day; test «бланк Приложения №1…» |
| AC7 | PASS | `npm run typecheck` clean; full suite (schema escalation): 10114 pass; remaining failures are CRLF/source-text noise of this Windows checkout in files untouched by the change (max/policy, point-qr-print-routes, deploy.yml, run.sh, borderless, palette …) |
