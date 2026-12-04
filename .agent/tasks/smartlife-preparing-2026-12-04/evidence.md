# Evidence

The current code is tested against the frozen acceptance criteria. Production recovery is already verified; the permanent code is awaiting CI and release.

- AC1 PASS: the target object resolved uniquely. After authenticated HTTP configure/promote, the retained Smart Life authorization returned HTTP 200 and one real temperature device. The recorded follow-up returned 22.1 degrees C, reported at 2026-12-04 13:23:09 UTC (`raw/recovered-device.log`). No fabricated sample, binding or journal mode write was made.
- AC2 PASS locally: the API regression changes only failed initial preparation to unavailable and retains connected accounts for retries. The dialog prefers the existing connected account, shows its live status and bounds reads to 20 seconds. GET polling never confirms or starts authorization.
- AC3 PASS locally, pending actual HA verification in CI: a fresh independent invocation of `verify.cjs` passed typecheck, targeted gate (3 files / 20 tests), coordinator (12 tests), private HTTP regressions (3 tests), and the i18n contract. Commands, real exit codes and raw output are recorded in `raw/local-verification.json` and sibling logs. No tests were skipped or baseline files changed.
- AC4 pending: the task must merge green into master and be verified on production before completion.

Operational credential backups remain private in the affected tenant's runtime directory. No tokens, QR payloads or credential contents are included in these artifacts.
