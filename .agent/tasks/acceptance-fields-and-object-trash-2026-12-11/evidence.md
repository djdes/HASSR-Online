# Evidence — acceptance-fields-and-object-trash-2026-12-11

Base: `origin/master` f0a841553 (PR djdes/hassr-online#513 already merged and running in production as build f0a8415).

## AC1. Separate batch fields in the acceptance row — PASS
- `src/lib/acceptance-batch-fields.ts`: `splitAcceptanceBatchInfo` (stored fields first, otherwise parsed from `batchInfo`) and `composeAcceptanceBatchInfo`; `acceptance-batch-fields.test.ts` 6/6.
- `acceptance-document.ts` normalizer keeps `batchVolume` / `batchNumber` / `productionDate` only when they are filled (the date must be ISO).
- Product acceptance dialog (`IncomingControlRowDialog`): the one text field became three inputs (volume, batch number, production date) with a hint. `batchInfo` is recomposed only when the user changed one of the three fields; a VSD (Mercury) fill resets them.
- Browser (`raw/browser-check.txt`, `raw/ac1-01-acceptance-fields.png`): the legacy row "25 кг, партия 778, 01.11.2026" opens as `25 кг` / `778` / `2026-11-01`. After the batch number was changed to 779-Б and the date to 02.11.2026 and the row was saved, the stored row has `batchVolume "25 кг"`, `batchNumber "779-Б"`, `productionDate "2026-11-02"`, `batchInfo "25 кг, партия 779-Б, дата пр-ва 02.11.2026"` (DB read after save).
- Clarification of the spec: the raw-material journal's row dialog (`RowDialog`, `incoming_raw_materials_control`) never had a batch field; there the Mercury batch text goes into the note. There is nothing to split there, so the three fields are in the product-acceptance dialog only. Raw-material rows still feed receipts through `batchInfo` parsing as before.

## AC2. Receipts read the new fields — PASS
- `incoming-receipts.ts`: when the structured fields are present, the quantity comes from `batchVolume` only, and batch number and production date come from the fields; otherwise `batchInfo` is parsed as before.
- `incoming-receipts.test.ts` ("Отдельные поля партии строки — раньше разбора текста"): batchNumber M-9, productionDate 2026-12-01, quantity 5 come from the fields although `batchInfo` holds unrelated text. Part of `raw/unit-tests.txt` (31/31).

## AC3. Equipment and room snapshots go to the trash — PASS
- New model `TrashedObject` (additive). `DELETE /api/equipment/[id]` → `trashEquipment`; `DELETE /api/settings/rooms/[id]` → `trashRooms`. Each creates the snapshot and deletes the object in one transaction.
- `raw/object-trash-live-check.txt` (live local DB, ALL PASS): the snapshot holds the fields, sensor mappings, lamp sessions and referencing journal entry ids; the object is gone after trashing.

## AC4. Restore, purge, 30 days — PASS
- `GET/POST /api/object-trash` (full workspace access; point scope via `canEditObjectAt`; purge/empty limited to visible items).
- Live check: restore keeps the same id, mappings, sessions and journal links; equipment without a live area → `areaMissing`; a taken room name → `nameTaken`; purge deletes the snapshot; the 30-day cleanup removes only old snapshots. `cron/purge-audit-log` calls `purgeExpiredObjectTrashEverywhere`.
- `object-trash.test.ts` 3/3 (request parsing).

## AC5. Interface — PASS
- Equipment page: «Убрать несколько» → two fridges checked → «В корзину: 2» → removed from the list; «Корзина» lists both with "удалится через 30 дней"; restoring №1 brings it back, №2 stays in the trash (`raw/ac5-01..04`).
- Point page, block «Цеха и помещения»: «Мойка» to the trash and restored (`raw/ac5-05..06`).
- Single delete confirmation: «Убрать в корзину? / В корзину уйдёт оборудование «Морозильный ларь»: 30 дней его можно восстановить.» (`raw/ac5-07`). A first version doubled the quotes («оборудование «…»»); fixed in ru/en/uz before commit.
- Texts in ru/en/uz; `npm run i18n:types` and `npm run i18n:locales` were run.
- Console errors: only the existing `/login` notice about a script tag (`raw/console-errors.txt`), none from the new screens.

## AC6. Quality — PASS
- Schema: one new model plus the back-relation on `Organization`; no changes to existing columns. Production applies it with `scripts/apply-safe-schema.cjs` during deploy.
- `npm run typecheck`: clean (`raw/typecheck.txt`).
- Unit tests: 31/31 (`raw/unit-tests.txt`).
- ESLint on changed files: 0 errors; the warnings are the same 5 as on master plus the "file ignored" notice for the e2e script (`raw/eslint-changed.txt` vs `raw/eslint-baseline-master.txt`).
- Full test gate (pre-commit hook escalated to the full suite: 86 related test files, over the 80 threshold): pass=9053, fail=1. The failure was `no-blank-word.test.ts`: the new hint «…в бланке одной графой» used the forbidden word. The hint now reads «Объём, номер партии и дата производства печатаются в журнале одной графой» (ru/en/uz), and `no-blank-word.test.ts` passes 5/5 (`raw/full-gate.txt`). The commit hook then re-ran the 86 related files. CI runs the full suite again because the schema changed.
- After merging origin/master (2406a4c95, #515): typecheck exit 0; full suite pass=9059, fail=0.
