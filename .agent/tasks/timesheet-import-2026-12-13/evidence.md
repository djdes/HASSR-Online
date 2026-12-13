# Evidence — загрузка табеля

Base 80489197. Branch `DJDES/timesheet-import`. Checked 2026-12-13 on Windows (worktree CRLF).

## AC1 Parser — PASS
`src/lib/timesheet-import.ts`: `parseTimesheetGrid` (pure) + `parseTimesheetWorkbook` (exceljs). Header row by «ФИО»,
columns by header text, day columns = 1..31 (numbers or dates). Month from header text («ноябрь 2026г») or sheet
title («11.26»). Names lose digits/spaces, «—» → null, rows without numeric «№» or «Итого/ВСЕГО» skipped, days past
month end dropped with a warning, formulas/rich text/«8,5» strings handled, «Я» = worked without hours.
Tests: `src/lib/timesheet-import.test.ts` (generated workbook: merged E1 header, formula, zero, «В», string hours,
day 31 in November, section rows, sheet without header, title-only month) — 6/6 pass.

## AC2 Matching — PASS
`src/lib/timesheet-match.ts` `matchStaffName`: exact (sorted tokens, ё/case; missing patronymic when unique),
ambiguous same-name → fuzzy, fuzzy (prefix / Damerau distance 1 / 2 for long words; at least one exact word),
none. Tests cover the four requested pairs and negatives.

## AC3 Mapping — PASS
`suggestBuildingForSubdivision` (all subdivision words stem-match the building name, Latin → Cyrillic for
«Montana», tie → none) and `resolveRowBuildingId` (mapping → single non-office building of the person → null).
Shared by the dialog counters and the apply route. Tests in `timesheet-match.test.ts` — 7/7 pass overall.

## AC4 API — PASS
- `POST /api/staff/timesheet/preview`: multipart `file` or JSON `{url}`; `googleSheetsExportUrl` accepts only
  `https://docs.google.com/spreadsheets/d/<id>`; download capped at 10 MB (content-length + streamed count),
  HTML login page → `notPublic`. Returns months+matches, subdivisions+suggestions, staff, buildings (point scope
  only), existing months. Test: `preview/route.test.ts` 2/2.
- `POST /api/staff/timesheet/apply`: zod validation, duplicate month → 400, foreign building → 400, optional
  `createMissing`/`create` (one person per name; position by `matchJobPositions` ≥0.9 or created via
  `createJobPosition`, now shared with `POST /api/positions`; seat-limit errors reported per name), per-month
  `deleteMany` + `createMany` in one `$transaction`, dedupe user/building/day (hours summed), audit
  `staff.timesheet-import`. Point-scoped manager: delete limited to `buildingId in scope`, rows outside scope skipped.
  Test: `apply/route.test.ts` 5/5.

## AC5 UI — PASS (static verification)
`src/components/staff/staff-timesheet-import.tsx`, button next to «Загрузить» on the staff page. Source step
(file / Google link) → preview: warnings, subdivision→object selects (localStorage per org), month include /
month / year override, «replaces» note, shifts per object, warning for objects with zero shifts (they would
count as closed in `loadShiftDays`), rows with status, person select (similar first), confirm / confirm all,
skip / create new, decisions propagate to the same person's other rows → apply → toast + refresh.
All strings in `staffManagement.timesheetImport` ru/en/uz, `message-contract.d.ts` regenerated.
Not exercised in a browser (no live DB session in this run); covered by typecheck (typed message keys), eslint and
route tests.

## AC6 Checks — PASS
- `npm run typecheck` — exit 0 (`raw/typecheck.txt`).
- eslint on changed files — exit 0 (`raw/eslint.txt`).
- Targeted tests incl. staff component tests and design-system guards — 46/46 (`raw/targeted-tests.txt`).
- `npm run i18n:check` — 108/108 (`raw/i18n-check.txt`). First run had 1 failure «translated/ sources are
  normalized» caused by CRLF checkout; regenerating with `npm run i18n:locales` produced zero content diff.
- `npm run test:changed` escalated to the full suite because the branch diff vs master contains the base commit's
  `prisma/schema.prisma`: 9192 pass / 19 fail (`raw/test-changed-full.txt`). All 19 are CRLF/Windows noise
  (`\n`-anchored source regexes, deploy.yml/run.sh bash, IndexNow local HTTP), none import or read the changed files.
- Not changed: `prisma/schema.prisma`, `src/lib/staff-shifts.ts`, `src/lib/journal-autofill.ts`.
