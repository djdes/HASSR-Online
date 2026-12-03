# Verification findings and fixes

- Legacy Tuya collection used UTC day/hour for cold readings. Fixed to use the organization's timezone and the document's responsible user.
- Comment PUT could write stale client temperatures over a concurrent sensor update. Sensor-mode writes now lock the row and update normalized corrections only.
- Equipment configuration synchronization could rewrite stored readings. It now skips entry synchronization in sensor mode.
- Point-scoped users could receive organization-wide device names. Device lookup now scopes by the session's points.
- Generated palette/borderless catalogs were stale after UI changes. Regenerated with repository tools; design checks pass.
- Initial extra-locale normalization check failed on CRLF artifacts. Regenerated locale artifacts; i18n check passes (107 tests).

Final typecheck and automatic full gate pending. No completion verdict issued yet.

Additional findings resolved: catch-up now rejects sensor-mode batches with explicit 403; ordinary auto-fill cannot be re-enabled even when the previous flag was true. Initial full Windows gate: 8073 pass / 17 fail. Unrelated LF-dependent source assertions pass after checkout normalization. Deploy fixture paths and organization path comparisons now work on Windows without skipping assertions. IndexNow non-fatal CLI test passes on supported Node 22 (Node 25 crashed in libuv). The 37 affected portability tests pass. No baseline changes or disabled tests. Fresh current-master typecheck pending; complete Linux CI matrix required before merge.

## CI follow-up: prewarm fixture (AC4)

- Observed on 74d606f: Linux shard 2/4 had 1880 passing tests and one failing prewarm-routes.sh suite; other shards, types, DB E2E and browser smoke passed. Raw evidence: raw/ci-failed-2.json.
- Reproduction: run src/lib/deploy-scripts.test.ts in a fresh environment. The temporary app directory has no local tsx/script, so the real npx refresh invocation may download packages and exceed the 30-second harness timeout, leaving an orphan npm process.
- Expected: route/header tests have no external npm/network/database dependencies.
- Smallest fix: stub only npx within these two fixtures, assert the exact refresh arguments, and cover both refresh success and refresh failure while keeping the real prewarm script and HTTP assertions. No production script or baseline changes.
- Reverification: raw/prewarm-fixed.log, 17 passed / 0 failed on Node 22. Full CI rerun pending.
