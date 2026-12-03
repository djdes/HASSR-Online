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

Backend targeted gate: 95 passed; frontend targeted gate: 349 passed; generated catalogs and palettes checked. Current-master typecheck pending. Full Linux Node 22 matrix must pass before merge.

Proof: `raw/backend-gate.log`, `raw/frontend-gate.log`, `raw/generated-checks.log`, `raw/windows-portability.log`, `raw/typecheck-master-final.log`.

Current master base: `19eb0ec4`. Backend gate: 95 passed (12 files). Frontend gate: 349 passed (78 files). Supported Node 22 portability recheck: 37 passed; no skipped assertions or baseline edits. Generated catalogs and palettes pass their freshness checks.

Initial full Windows run: 8073 passed, 17 failed in unrelated environment-sensitive tests. See problems.md and raw/gate-clean.log. Current-master typecheck is running. Draft PR must pass the complete Linux Node 22 typecheck and all four full test shards before merge. No completion verdict is claimed yet.
