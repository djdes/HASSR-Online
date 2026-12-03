# Temperature history repair evidence

Frozen scope: `spec.md`. No schema, credentials, device configuration or journal mode changes.

- AC1: The chart reads organization/equipment/period-scoped compatible history and actual mapping timestamps without requiring `temp_control`. Executed route fixtures prove current-only, empty, invalid-period, unauthenticated, foreign-organization and foreign-point behavior. Invalid/missing values never become zero.
- AC2: Current `cold_equipment_control` wins over legacy `temp_control`. An executed collector fixture with only the current template proves the legacy write and modern journal mirror. Legacy fallback is covered separately.
- AC3: Equipment status merges the latest real mapping with legacy Tuya history, preserving the existing 120-minute threshold. Pairing alone produces no reading. Tests cover mapping timestamps, negative/zero readings, stale humidity and deduplication.
- AC4 local verification PASS: fresh route/helper/point tests: 11 passed. Fresh targeted gate: 13 passed in 2 files, exit 0. Fresh Node 22 typecheck: exit 0. Master delivery remains gated on green PR checks; this snapshot does not claim release completion.

Raw results: `raw/tests-fresh.log`, `raw/gate.log`, `raw/gate-fresh.log`, `raw/typecheck-node22.log`.

Fresh verification against code head `03d7397f1e4d31e7acaa4a8d03d99d229faa16c8`: `raw/verification-routes.log`, `raw/verification-typecheck.log`, `raw/verification-gate.log`. Source inspection confirms organization/point/period checks, actual mapping timestamps, current-template preference and the unchanged status freshness threshold. Evidence logs are UTF-8; frozen specification wording is unchanged.

PR verification: `.github/workflows/temperature-history-check.yml` covers the repaired paths, with Node 22, typecheck, the existing targeted/auto-escalating gate using the PR's actual diff, and point access regression tests. Existing full sensor-workflow filters did not include these paths. No failing checks or baselines are skipped or changed.

Read-only production diagnosis: `raw/tuya-readonly.json`. Existing production Tuya credentials returned code 28841002, `IoT Core service subscription has expired.` No measurements were available and no collection or journal writes were triggered. Cloud access must be restored separately; code changes cannot renew the subscription. Official references:

- https://developer.tuya.com/en/docs/iot/error-code?id=K989ruxx88swc
- https://support.tuya.com/en/help/_detail/Kc3n6kr7kllhc

Limits: mappings retain their latest real sample, not a continuous historical time series. Legacy collected history remains available. Physical sensor rating and final refrigerator/freezer association still require the user's equipment choice; this repair does not move the device or enable autofill.
