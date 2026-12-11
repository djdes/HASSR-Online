# Evidence — object name wherever a QR is printed (2026-12-11)

Checks on the current tree (branch on origin/master f0a841553):

- `npm run typecheck` — exit 0.
- `npm run test:changed` — 74 files, pass=330, fail=0.
- `node --import tsx --test src/lib/qr-object-name.test.ts` — 5/5 pass (the rule and source guards).
- ESLint on all changed source files — clean.

Local run (dev server, local PostgreSQL, demo org with per-object journals and two objects).
Log: `raw/e2e-log.json`. Screenshots in `raw/*.png` (kept locally; PNGs are git-ignored).

| AC | Result | Proof |
|----|--------|-------|
| AC1 inspector sheet | PASS | point QR: «Объект: Пищеблок МАОУ Одинцовская СОШ №5»; org QR: «Все объекты организации». Object address, legal address and QR still present (`raw/e2e-log.json` → inspectorSheet; `01-sheet-point.png`, `02-sheet-org.png`). |
| AC2 «Пришла проверка» full-screen QR | PASS | under «ООО «Демо»»: «Все объекты организации» (`data-qr-point`, `04-inspection-fullscreen.png`); the scope pill is unchanged. Keys `inspectionDay.qrAllObjects` in ru/en/uz. |
| AC3 own journal QR | PASS | API returns `organizationName` and `object` (named / all); the dialog shows «Объект: Пищеблок МАОУ Одинцовская СОШ №5» under the QR (`03-own-journal-qr-dialog.png`); the print sheet gets the `.place` block (org + object), as the source guard checks. Keys `ownJournals.qr.object/objects/allObjects` in ru/en/uz. |
| AC4 certificate PDF | PASS | `GET /api/certificate?from=2026-12-01&to=2026-12-10` → 200 application/pdf; the text under the org name reads «Все объекты организации» (`05-certificate.png`). |
| AC5 nothing removed | PASS | Diff only adds lines; posters, labels, badge sign and the inspector portal are untouched; source guards keep the sheet's address, legal address and QR. |

No schema change; nothing to apply on deploy.
