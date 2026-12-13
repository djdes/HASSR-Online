# Problems — fresh verification (2026-12-13)

A fresh verifier read the code against `spec.md` (tree: 2d5ca402e + merge of `origin/master`
ef3890487). Verdicts: AC1 PASS, AC2 FAIL, AC3–AC6 PASS, AC7 PASS for what it could check
(i18n keys in ru/en/uz, no hard-coded Russian, no new box borders, 105 tests in 15 targeted
files green). Each finding below was re-checked against the code before fixing.

## P1 (should-fix, AC2) — a point manager could change any object's style

- `src/app/api/settings/buildings/[id]/brand/route.ts` and `.../brand/[kind]/route.ts`:
  `authorize` checks `admin.full` and the organization, not point scope. These paths are not
  company-only in the proxy (`COMPANY_ONLY_API_PREFIXES` in `src/lib/point-scope.ts`), so a
  manager with `pointScope: ["b-1"]` (has `admin.full`) got 200 on
  `PATCH /api/settings/buildings/b-2/brand`, could reset or upload files for any object. The
  spec: rights «как у «Фирменного стиля»» — the organization's brand is company-only
  (`/api/settings/organization` prefix, the page redirects point managers to `/dashboard`).
- Fix: both `authorize` refuse a point-scoped user with 403 `COMPANY_ONLY_API_ERROR` (as the
  organization's brand); `brand-objects` does the same in the route (defence in depth — the
  proxy already blocks it); the object page hides the brand row from point managers (its link
  leads to a company-only page). Tests for all three routes.

## P2 (should-fix, AC5) — the printed HACCP policy mixed two styles

- `src/app/(dashboard)/production-control/haccp/policy/print/page.tsx:64`:
  `loadPrintBrand(organizationId)` without the object, while the sheet header
  (`loadPpkPrintOrg(organizationId, scope.buildingId)`) already shows the object's logo and
  colour → QR frame and centre of the organization next to the object's logo.
- Fix: `loadPrintBrand(organizationId, { buildingId: scope.buildingId })`.

## P3 (minor, AC6) — an implicitly opened object could silently switch to «Все объекты»

- `src/app/(dashboard)/settings/organization/branding/page.tsx`: without `?object=` the page
  opens the object from the header when it has its own style (deliberate: otherwise a first
  logo would land on one object only; the spec's «из меню — сразу на стиль объекта» is kept
  for objects that have their own style). After «Сделать как у всех» (or clearing its last own
  field) `router.refresh()` re-resolves the default → the form switches to «Все объекты» and
  the next edit changes every object.
- Fix: when the object was chosen implicitly, the form writes `?object=<id>` into the address
  (`history.replaceState`, which the Next.js router follows), so refreshes keep the object.

## P4 (minor) — a file uploaded again after a reset reused the old address

- `src/lib/point-brand.server.ts` `setPointBrandFile`: a new `BuildingBrandFile` row starts at
  `version 1`; after a reset or removal the next upload/copy gets the same `?v=1` URL with new
  bytes, cached `public, max-age=300` → the old logo for up to 5 minutes.
- Fix: a new row starts at `brandFileStartVersion()` (seconds since 2026-01-01), increments as
  before. (The organization's own logo has the same pattern — out of scope, not changed.)

## Re-verification (fresh verifier, code 47eae9580 = 9ea85fcab)

P1 FIXED, P2 FIXED, P3 FIXED, P4 FIXED; AC1–AC7 PASS; no new problems. Checks after the fixes:
`npm run typecheck` 0 errors, full suite 9277 pass / 0 fail, ESLint 0 errors / 0 warnings on the
13 changed files, live browser check of P3 and P4 (`raw/live-check.md`).
