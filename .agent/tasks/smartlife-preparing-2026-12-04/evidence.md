# Evidence

The current code is tested against the frozen acceptance criteria. Production recovery is already verified; CI passed on 3bbbb1e3. The branch is being refreshed with current master before final release.

- AC1 PASS: the target object resolved uniquely. After authenticated HTTP configure/promote, the retained Smart Life authorization returned HTTP 200 and one real temperature device. A further follow-up returned 22.2 degrees C, reported at 2026-12-04 13:40:46 UTC (`raw/recovered-device.log`), demonstrating continuing real updates beyond the original five-minute rollback. No fabricated sample, binding or journal mode write was made.
- AC2 PASS locally: the API regression changes only failed initial preparation to unavailable and retains connected accounts for retries. The dialog prefers the existing connected account, shows its live status and bounds reads to 20 seconds. GET polling never confirms or starts authorization.
- AC3 PASS: a fresh invocation of `verify.cjs` passed typecheck, targeted gate (3 files / 20 tests), coordinator (12 tests), private HTTP regressions (3 tests), and the i18n contract. Actual Linux HA runtime CI passed two-tenant isolation, denied foreign owner tokens, private stable HTTP without a pending trial, recovery from simulated HTTP rollback and retained owner authorization (`raw/real-runtime-ci.log`, Actions run 47343895532). Commands, real exit codes and raw output are recorded in `raw/local-verification.json` and sibling logs. No test assertions or baseline files were skipped or changed.
- AC4 pending: the task must merge green into master and be verified on production before completion.

Operational credential backups remain private in the affected tenant's runtime directory. No tokens, QR payloads or credential contents are included in these artifacts.
