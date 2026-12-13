# Загрузка табеля сотрудников («Загрузить табель»)

Frozen 2026-12-13, before implementation. Base: 80489197 (StaffShift / BuildingClosedDay schema + `src/lib/staff-shifts.ts`).

Request: an organization uploads its monthly staff timesheet (xlsx export of a Google Sheet, one sheet per month,
header row «№ / ФИО / подразделение / должность / 1..31», day cells = hours) and the system stores who worked
where on which day in `StaffShift`. `loadShiftDays()` treats a month with any StaffShift row of the org as
"timesheet month", so an import REPLACES the org's rows of every imported month in one transaction.

Out of scope / must not change: `prisma/schema.prisma`, `src/lib/staff-shifts.ts`, `src/lib/journal-autofill.ts`.
No schema changes. Remembered subdivision mappings live in the browser (localStorage per org), not in the DB.

## Acceptance criteria

- AC1 Parser (`src/lib/timesheet-import.ts`): xlsx buffer -> months[] (one per sheet with a «ФИО» header row) with
  rows `{ name, rawName, subdivision, position, days: {day: hours|null} }`. Month/year from header text
  («ноябрь 2026г») or sheet title («11.26»). Names lose digits/extra spaces; «—» subdivision = none; section rows
  («Администрация», «Итого:», «ВСЕГО:») skipped; day columns beyond the month dropped; formulas/rich text/strings
  with numbers handled. Unit tests on a generated workbook.
- AC2 Matching (`src/lib/timesheet-match.ts`, pure, client-safe): exact (case/ё/word-order insensitive, missing
  patronymic) / fuzzy (word prefix, one-letter typos: «Андриянов Артур»≈«Адриянов Артур», «Проскуряков»≈«Проскуриков»,
  «Шафиков Владислав»≈«Шафиков Влад», «Камилла Печенкина»≈«Печенкина Камила») / none. Ambiguous candidates never
  auto-exact. Unit tests.
- AC3 Subdivision -> Building suggestion by fuzzy name (`КУРУМ`->`Ресторан "Курум"`, `ВОЛКОВСКАЯ`->`Бар "Волковский"`,
  `БЛИННАЯ (Асыр)`->`Блинная "Асыр"`, not `Блинная "Выкат"`); unmapped / «—» rows fall back to the person's single
  non-office building, else no building. Shared resolver used by UI counts and the apply route. Unit tests.
- AC4 API: `POST /api/staff/timesheet/preview` (multipart `file` or JSON `{url}` for a public Google Sheets link,
  converted to `/export?format=xlsx`, host-checked, 10 MB cap) -> months, matches, suggestions, staff, buildings,
  existing timesheet months, warnings. `POST /api/staff/timesheet/apply` -> validates months/rows/days/buildings,
  optional `createMissing`/per-row `create` via `createStaffMember` (position matched by name or created with the
  positions-route logic, shared helper), replaces StaffShift rows per month in one transaction (dedup per
  user/building/day), returns counts; audit log `staff.timesheet-import`. Management only (403 otherwise);
  point-scoped managers write and delete only rows of their buildings.
- AC5 UI: «Загрузить табель» button on the staff page opens a dialog: file or Google Sheets link -> preview per month
  (month/year override, include toggle, replace warning), subdivision->object selects (remembered per org in
  localStorage), rows with match status and person select (fuzzy needs confirmation, not found -> skip / create /
  pick), shifts per object counts -> «Загрузить» -> result toast + refresh. All strings in ru/en/uz via next-intl,
  `npm run i18n:types` regenerated.
- AC6 Checks: unit tests for parser, matcher, mapping, apply route (mocked db) pass; `npm run typecheck`,
  `npm run test:changed`, eslint on changed files, `npm run i18n:check` (judged against clean-base CRLF noise).
  Evidence in `.agent/tasks/timesheet-import-2026-12-13/`. Branch `DJDES/timesheet-import` pushed, PR into master
  with a Russian description; no merge/deploy.
