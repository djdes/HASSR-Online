# AltStore evidence — awaiting the real macOS build

Frozen scope: spec.md. App source behavior is unchanged.

- Packaging negative tests: 6 passed locally; raw/python-tests-fresh.txt.
- Workflow target/resource contract: PASS; raw/local-verification.json.
- Targeted root gate: PASS, no related root tests selected; raw/test-gate.txt.
- Root typecheck: PASS; raw/typecheck.txt. Actual iPhoneOS IPA: pending CI.
- Native unit/UI tests and actual binary verification: pending GitHub macOS CI.
- Real AltStore account signing, iPhone installation and printer output: UNVERIFIED,
  require the user's hardware/account and are outside the automated acceptance scope.

No device IPA is claimed until it is downloaded and independently inspected.
