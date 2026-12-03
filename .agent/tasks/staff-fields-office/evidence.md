# Staff fields and workplace consistency

## Current-code verification

- AC1: PASS. The shared legacy floating-select rule raises the label above the positioned native select and balances the value padding. Chrome measures light, dark and portal-dialog cases before/after: 24px -> 18px top padding, 2px bottom padding, unchanged 48px height, label visible and fitting. Plain selects, grid controls and framed fields retain their original padding. See `raw/floating-select-browser.json` and the reproducible `browser-layout.py` fixture.
- AC2: PASS. Shared `BuildingChips` uses only non-office objects, keeps the single-object selector, and counts only real objects when collapsing. Server-rendered checks cover all three maintained locales and office-only organizations.
- AC3: PASS. Pure-helper checks cover preserving office/unavailable assignments on opening, explicit object transitions, duplicate/stale IDs, and primary-object cleanup while preserving unseen scoped assignments. The form does not rewrite existing data merely by rendering. Backend permissions and administrative office records are unchanged.
- AC4: PASS. The two explanatory messages exist in ru/en/uz, with the generated message contract. Ten workplace regressions pass; four existing select-frame regressions pass. The targeted gate passes 308 tests across 71 files.
- AC5: Current-code verification PASS: Node 22 TypeScript check exits 0 after correcting the test helper locale type; the fresh targeted gate passes 308 tests. Final delivery is independently verified through the linked PR, requiring successful current-head checks, no conflicts and squash merge to master.

## Commands

- `npm run i18n:types` and `npm run i18n:locales` regenerate/normalize locale outputs.
- Node 22: `node --import tsx --test src/lib/staff-workplace-options.test.ts src/components/staff/building-chips.test.ts` (10/10 PASS).
- Node 22: `node --import tsx --test src/components/ui/select-frame.test.ts` (4/4 PASS).
- `python .agent/tasks/staff-fields-office/browser-layout.py` (PASS).
- `npm run test:gate` (308 PASS, 0 FAIL, 71 files).
- Node 22: TypeScript incremental check using `tsconfig.typecheck.json`; raw output in `raw/typecheck.txt`.

## Scope and limits

CI follow-up: the existing PR workflows did not match these files, so no remote checks were emitted. `staff-workplace-check.yml` now runs Node 22 typechecking, the targeted gate using the PR base/head range, and existing select-frame regressions for changes to shared select CSS and workplace components/helpers. The branch was refreshed with master before rechecking.

Browser measurements use isolated local fixtures with the actual shared CSS, rather than a production account. No schema changes, data migration, permission changes or deployment commands are needed. An existing administrative assignment is shown as preserved until an explicit workplace choice replaces it.
