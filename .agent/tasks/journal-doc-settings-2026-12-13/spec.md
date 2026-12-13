# Journal document settings — period title, inherited readings, periodicity, period hint

Task id: `journal-doc-settings-2026-12-13`. Base: `origin/master` 4c773961.
Out of scope (touched in parallel by another engineer): `src/lib/journal-autofill.ts`,
`src/lib/staff-shifts.ts`, `src/lib/staff-journal-autofill.ts`, `prisma/schema.prisma`.
No schema change.

## AC1 — auto title follows a period change
- PATCH `/api/journal-documents/[id]` that changes `dateFrom`/`dateTo`: when the title being
  saved (body `title`, else the stored one) is the auto title of the OLD period —
  `<name> — <period label>` as built by `buildDocumentAutoTitle` (with or without the org
  period overrides), optionally with the « (N)» uniqueness suffix, or a legacy auto title
  `<name> · <label from journal-period.ts>` — the period part is replaced by the label of
  the NEW period (`<name> — <new label>[ (N)]`).
- A custom title (anything else) is saved untouched.
- The `retitle` helper is shared (extracted from `journal-created-period.ts`), pure, and
  unit-tested (hyphen-less legacy, suffix, custom title, perpetual).
- Settings dialogs show the server title after save: the PATCH response's
  `document.title` is used where a client keeps the title in local state.

## AC2 — readings per day are inherited by a new document
- New `cold_equipment_control` documents copy `readingMode` per equipment item from the most
  recent previous document of the same template at the same building (match by
  `sourceEquipmentId`, else item `id`); `climate_control` documents copy `controlTimes`.
- Applies to manual create (POST `/api/journal-documents`) and auto-create
  (`ensureActiveDocument` in `journal-auto-create.ts`; next-period creation too). The copy
  path (`journal-document-copy.ts`) already copies the whole config — verified, no change
  unless needed.
- A pure merge function with unit tests.

## AC3 — header periodicity matches the configured readings
- Default «Периодичность контроля» for cold equipment / climate depends on the number of
  readings (cold: minimum readings across items; climate: number of control times):
  1 → «Ежедневно, один раз в смену …», 2 → existing text, 3 → «… три раза в смену …»,
  climate 4+ → «… несколько раз в смену …».
- `readControlPeriodicity(config, code)` returns the count-matching default when the stored
  text is missing or is any default variant (current or legacy); custom text is untouched.
- PATCH/POST store the count-matching default when the stored/sent text is a default
  variant and the config changes.
- Translations of every variant in ru/en/uz; `standardPeriodicityKey` maps each variant.
- Unit tests.

## AC4 — period hint in «Настройки → Периоды журналов»
- Journals whose effective period is half-monthly show a short hint: two documents a month;
  «Месяц» keeps one document per month. i18n ru/en/uz.

## AC5 — checks
- `npm run typecheck`, `npm run test:changed`, eslint on changed files pass (CRLF noise
  compared with clean master).
