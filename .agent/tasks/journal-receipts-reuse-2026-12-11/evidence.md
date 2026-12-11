# Evidence — journal-receipts-reuse-2026-12-11

Local checks: PostgreSQL 16 (`haccp_dc`), `next dev -p 3000`, test org ООО «РАНКОН»
(owner@ui.local). Raw artifacts are in `raw/`.

## AC1. Shared receipt picker — PASS
- `src/lib/traceability-receipts*.ts` → `src/lib/incoming-receipts{,.server,.test}.ts`
  (git mv). A receipt also carries `manufacturer`, `receivedTime`, `expiryTime`, `documents`.
- `src/components/journals/receipt-picker.tsx`, messages `journalControls.receiptPicker.*` (ru/en/uz).
- `GET /api/receipts`; `src/app/api/traceability/receipts/route.ts` re-exports the same `GET`.
- `raw/api-auth.txt`: `/api/receipts` 200 receipts=3, `/api/traceability/receipts` 200 receipts=3 same=true;
  `raw/api-unauth.txt`: 401 for both without a session.
- `raw/receipts-check.txt`: live DB check (#508 script on the renamed modules), ALL PASS.

## AC2. Product write-off — PASS
- «Наименование ТМЦ» is `SuggestInput` (memory `product` + document list); the old select +
  «add a new name» pair is gone.
- `raw/browser-check.txt`: picking «Сахар-песок» fills `Сахар-песок | 1205 | 50 кг`; typing «Кра»
  suggests `Крахмал Lyckeby PU 51-010 | Крахмал EXP-Pulpiz | красная смородина`.
  Screenshots `ac2-01…04`.
- Unit tests `receiptToWriteoffFields` (dd.mm.yyyy date, quantity with unit, supplier).

## AC3. Metal impurities — PASS
- Supplier and raw material are `SuggestInput` fields; `resolveOptionId` matches an existing list
  item case-insensitively, otherwise `new-supplier:` / `new-material:` (existing `saveRow` logic).
- `raw/browser-check.txt`: picking «Крахмал» fills `Крахмал Lyckeby PU 51-010 | ООО Тара-Сервис | 25`;
  saved row shows supplier, raw material and 25 kg (`ac3-02-metal-saved.png`).

## AC4. Perishable rejection «Заполнить из приёмки» — PASS
- `src/components/journals/receipt-import-dialog.tsx`; menu item in «Добавить» of `perishable_rejection`.
- `raw/browser-check.txt`: day 10.12.2026 lists «Сахар-песок»; «Выбрать все» → «Добавить 1 строку» →
  row added (toast «Добавлено строк: 1», `ac4-03`); reopening shows it as «уже в журнале» and the
  button disabled (`ac4-04`). With nothing selected the button reads «Добавить» (ICU `=0`).
- DB: `receiptKey = "acceptance:cmxikzcqd002boj7ddustidzn:d2"` persisted in the row.
- Unit tests: `receiptToPerishableFields`, `receiptKey` survives `normalizePerishableRejectionConfig`,
  `receiptDays`.

## AC5. Traceability output from finished-product log — PASS
- `src/lib/finished-outputs.ts` (+ tests, 5/5), `finished-outputs.server.ts`,
  `GET /api/finished-outputs?documentId=` (org, point, journal ACL; no access to
  `finished_product` → empty list), `finished-output-picker.tsx` under «Наименование ПФ».
- `raw/finished-outputs-check.txt`: live DB, 7/7 ALL PASS (point scoping, 14 days, release "no",
  other org, dedupe by name, shared document).
- `raw/browser-check.txt`: list `Котлета по-киевски / изготовлено 11.12.2026 08:15 · выход 150 ||
  Пельмени домашние / …`; picking sets ПФ = «Котлета по-киевски» (`ac5-01`, `ac5-02`).
- `raw/api-auth.txt`: 200 with two outputs; unknown document 404.

## AC6. «Редактировать списки» in the «…» menu — PASS
- Acceptance, perishable, traceability, fryer: visible buttons 0, menu has «Редактировать списки»
  (`raw/browser-check.txt`, screenshots `ac6-01…04`); fryer: the lists dialog opens from the menu.
  Menu items stay behind the existing closed / read-only conditions.

## AC7. Red master «бланк» test — PASS
- `src/lib/no-blank-word.test.ts` exceptions; `raw/unit-tests.txt` includes it (24/24 pass).

## AC8. Quality — PASS
- `npm run i18n:types`, `npm run i18n:locales` (stale extra-locale catalogs regenerated);
  `raw/typecheck.txt` exit 0.
- Unit: `raw/unit-tests.txt` 24/24. Gate: `raw/test-changed.txt` (escalated to the full suite).
- ESLint (`raw/eslint.txt`): warnings in changed files equal the master baseline
  (acceptance 3, metal 3, write-off 1, traceability 5; three unused imports this change left
  in traceability were removed).
- Browser console: only the pre-existing login-page "script tag" warning (`raw/console-errors.txt`).
