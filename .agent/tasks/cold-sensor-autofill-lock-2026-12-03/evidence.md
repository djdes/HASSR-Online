# Sensor autofill verification

## AC1 ? PASS

Device prerequisite, manager-only toggle, audit, Tuya/external mappings and organization-local slots.

Proof: `src/lib/cold-sensor-autofill.ts`, `src/lib/cold-sensor-autofill.server.ts`, `src/app/api/journals/cold-equipment/sensor-autofill/route.ts`, `src/lib/iot-auto-fill.ts`, `src/app/api/external/sensors/route.ts`, `raw/sensor-tests-verify.log`.

## AC2 ? PASS

List/document/settings panel, disabled temperature editing and manual automation; corrections stay available; QR guard tested.

Proof: `src/components/journals/cold-sensor-autofill-bar.tsx`, `src/components/journals/cold-equipment-document-client.tsx`, `src/lib/equipment-fill-api-localization.test.ts`, `raw/sensor-tests-verify.log`, `raw/integration-verify.log`.

## AC3 ? PASS

Manual write paths guarded. Correction writes lock the row and preserve live readings. Synthetic fill skipped.

Proof: `src/app/api/journal-documents/[id]/entries/route.ts`, `src/lib/cold-sensor-autofill.test.ts`, `src/lib/journal-autofill.test.ts`, `raw/final-regressions.log`.

## AC4 ? UNKNOWN

95 backend and 349 frontend targeted tests pass; both pre-commit hooks pass. Local typecheck passed before incoming master #403. Current-head typecheck and full Linux matrix pending; no merge until green.

Proof: `raw/backend-gate.log`, `raw/frontend-gate.log`, `raw/generated-checks.log`, `raw/windows-portability.log`, `raw/typecheck-master-final.log`, `raw/frontend-commit.log`, `raw/typecheck-current-head.log`.

Current master base: `5da3dd06`, merged without conflicts. Backend pre-commit: 95 passed (12 files). Frontend pre-commit: 349 passed (78 files). Supported Node 22 portability recheck: 37 passed; no skipped assertions or baseline edits. Generated catalogs and palettes synchronized after master #403.

Initial full Windows run: 8073 passed, 17 failed in unrelated environment-sensitive tests. See problems.md and raw/gate-clean.log. The platform-specific failures were reproduced, fixed through LF checkout normalization and portable test paths, and rechecked. Draft PR must pass current-head typecheck and all four full Linux Node 22 test shards before merge. No completion verdict is claimed yet.
