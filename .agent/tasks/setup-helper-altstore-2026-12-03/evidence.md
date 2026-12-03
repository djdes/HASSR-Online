# AltStore evidence — awaiting the real macOS build

Frozen scope: spec.md. App source behavior is unchanged.

- Initial packaging negative tests: 6 passed locally; raw/python-tests-fresh.txt.
- Workflow target/resource contract: PASS; raw/local-verification.json.
- Targeted root gate: PASS, no related root tests selected; raw/test-gate.txt.
- Root typecheck: PASS; raw/typecheck.txt. Actual iPhoneOS IPA: pending CI.
- Native unit/UI tests and actual binary verification: pending GitHub macOS CI.
- Real AltStore account signing, iPhone installation and printer output: UNVERIFIED,
  require the user's hardware/account and are outside the automated acceptance scope.

Initial CI compiled the device app and passed 7 unit + 3 UI tests, but correctly
rejected UIDeviceFamily [1, 2]. See problems.md and raw/failed-ios-check-8/.
The target-level iPhone fix requires fresh CI. No device IPA is claimed until it
is downloaded and independently inspected.

After the fix: 7 packaging tests pass (including rejection of an unexpected iPad
target), fresh local workflow/project verification passes, root typecheck and
targeted gate pass. See raw/python-tests-fresh.txt, raw/local-verification.json,
raw/typecheck-fix.txt and raw/test-gate-fix.txt.
