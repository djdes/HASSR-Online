# Resolved verification findings

All acceptance criteria are PASS for application commit 901855e677b159e223d8c4a450f3782f3fe2db3d; no unresolved findings remain. Fresh Linux Node 22 typecheck, all four full test shards, DB E2E and browser smoke passed (raw/linux-ci-pass.json).

- Legacy Tuya collection used UTC day/hour. Cold readings now use the organization timezone and document responsible user.
- A correction PUT could overwrite a concurrent sensor update. It now locks the row and writes normalized corrections only.
- Equipment configuration synchronization could rewrite readings. Sensor mode skips entry synchronization.
- Point-scoped users could receive other points' device names. Device lookup now respects session point scope.
- Catch-up and repeated ordinary auto-fill activation now explicitly reject sensor-mode writes with 403.
- Locale catalogs and generated palette/borderless artifacts were regenerated after merging master.
- Initial Windows full run: 8073 pass / 17 fail in environment-sensitive tests. LF checkout normalization and portable fixture paths resolved the identified cases. Supported Node 22 fixed a Node 25 libuv crash; 37 focused portability tests passed. No test assertions or baseline entries were disabled.
- Initial Linux shard 2/4: 1880 pass / 1 fail (prewarm-routes.sh). The route/header fixture invoked real npx from a temporary directory, allowing network downloads and a 30-second harness timeout. Only the fixture now stubs npx, checks exact refresh arguments and covers refresh success and failure. The real prewarm script and HTTP assertions remain exercised; all 17 deploy-script tests passed twice, and the fresh full Linux shard passed. Raw reproduction: raw/ci-failed-2.json; fix checks: raw/prewarm-fixed.log and raw/prewarm-commit.log.
