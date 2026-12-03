# Smart Life QR onboarding evidence

Frozen acceptance criteria: `spec.md`. Tested feature head: `a951451b74aa862f14f70500898930501e978c1c`. Squash merge into master: `e728f57ff793537f0acbc724f872a81522e470d8`, PR #415.

Fresh verification of the released implementation: all 11 PR checks passed, including real two-instance Home Assistant isolation, four full-suite shards, independent full tests/build, current typecheck, browser smoke and DB E2E. Coordinator unit suite: 12 passed. Policy/provider/API suite: 17 passed. Explicit sensitive-form POST regression passed. The old installer/405/form findings are resolved without baseline changes or skipped assertions.

- AC1: Automated onboarding/expiration/confirmation/disconnection checks PASS. Actual first user authorization remains pending.
- AC2: PASS. Current permissions, impersonation, point scope and foreign connection/binding rejection tests passed. Real runtime smoke rejected foreign owner tokens.
- AC3: PASS. Authorized entry/entity ownership, equipment constraints, unique bindings and connector-only cleanup tests passed.
- AC4: Automated conversion, timestamps, freshness, deduplication, enabled-mode dispatch and retry checks PASS. Physical freezer sample remains pending.
- AC5: CI PASS with two real HA runtimes, distinct configurations/tokens/ports and restart recovery. Production installed Home Assistant 2026.12.0/Python 3.14.2; fresh two-instance/restart smoke PASS. Permanent coordinator health: authenticated 200, unauthenticated 401; only 127.0.0.1:8130 listens; collection cron secret is configured. See raw/production-runtime.json.
- AC6: PASS for localized ru/en/uz implementation, generated contracts, sensitive form security and browser smoke. No account password or public HA administration UI.
- AC7: PASS. Current-code CI checks above and raw local reconciliation are recorded. Earlier mixed-snapshot local failures are disclosed in `raw/local-gate-reconciliation.json`; those results are not substituted for current Linux CI.
- AC8: Green conflict-free PR squash-merged. Runtime is installed and healthy. Website deployment hit the existing 12 GB build heap limit; the separate frozen deployment recovery task covers its fix. Actual account scan and first journal reading are pending user authorization and a suitable physical sensor.

Overall verdict: INCOMPLETE - website deployment recovery and live user onboarding remain. Do not claim the freezer is connected. No credentials, real QR payloads or device measurements are stored in this task bundle.
