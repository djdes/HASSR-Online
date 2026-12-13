# Evidence — journal-doc-settings-2026-12-13

## AC1 — auto title follows a period change
- `src/lib/journal-document-retitle.ts`: `replaceTitlePeriod` (extracted from
  `journal-created-period.ts`, which now reuses it), `retitleForPeriodChange`,
  `serverDocumentTitle`.
- Old-period labels recognised: auto label with/without org period overrides, plain
  `formatJournalPeriodLabel`, legacy `journal-period.ts` labels («Декабрь 2026, с 1 по 15»,
  «декабрь 2026 г.», «2026 г.»…) with the « · » separator, oldest half-month label without
  year. « (N)» suffix kept. Name part is not compared with the template name (dialogs use
  template name, constants or translations) — the exact old-period tail is the signal.
- PATCH `/api/journal-documents/[id]`: when the saved period differs from the stored one,
  the title being saved (body or stored) is retitled; custom titles untouched.
- Clients that keep the title in local state after PATCH with dates (audit protocol, audit
  report, metal impurity) now show `document.title` from the response; list dialogs
  (hygiene, health, staff toolbar) close and `router.refresh()`.
- Tests: `src/lib/journal-document-retitle.test.ts` (8), `journal-created-period.test.ts`
  still green.

## AC2 — readings per day inherited
- `src/lib/journal-readings-carry.ts` `inheritReadingsFromPrevious` (cold: `readingMode`
  by `sourceEquipmentId`, manual rows by `id`; climate: `controlTimes`, normalised).
- POST `/api/journal-documents`: previous doc of the same template with the same
  `buildingId`; applied to server-built cold/climate configs (explicit body config wins).
- `journal-auto-create.ts`: `inheritPreviousReadings` in `ensureActiveDocument` and the
  next-period creation.
- `journal-document-copy.ts` does not support cold/climate (`DOCUMENT_COPY_SUPPORTED_CODES`)
  — no change needed.
- Tests: `src/lib/journal-readings-carry.test.ts` (4).

## AC3 — header periodicity matches readings
- `control-periodicity.ts`: `READINGS_CONTROL_PERIODICITY` (once / twice = existing text /
  thrice / climate many), `readingsPerShift` (cold: minimum across rows; climate: number of
  control times, default 1), `getDefaultControlPeriodicity(code, config?)`,
  `isDefaultControlPeriodicity`, `alignControlPeriodicityWithConfig`;
  `readControlPeriodicity` returns the count-matching default for missing or default texts.
- Stored text aligned in PATCH, POST, `[id]/cold-equipment` and `[id]/climate` routes.
- i18n: `journalWidgets.periodicity.{cold_equipment_control_once, _thrice,
  climate_control_once, _thrice, _many}` in ru/en/uz; `standardPeriodicityKey` maps them.
- Tests: `control-periodicity.test.ts` (+4), `control-periodicity-presentation.test.ts` (+1).

## AC4 — period hint
- `journalPeriodHintKey` + hint under the journal name in
  `settings/journal-periods/journal-periods-client.tsx`; `settingsJournalPeriods.halfMonthlyHint`
  ru/en/uz. Test in `settings-journal-periods-presentation.test.ts`.

## AC5 — checks
See `evidence.json` for command results.
