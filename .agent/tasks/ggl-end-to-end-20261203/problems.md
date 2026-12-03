# Remaining verification

- AC5 (UNKNOWN): current outgoing-confirmation refinement passed 113 related tests and live GET-only replay of real review 25533562; local typecheck/final-head CI still needs its result. Expected: current typecheck and targeted gate pass. Action: inspect results, fix only concrete failures, rerun affected checks. Files: GGL client and native contract tests.
- AC7 (UNKNOWN): main fixes and live-price fix are already green, merged and deployed. The last outgoing-confirmation refinement must also reach green master and production. Expected: mergeable green PR and matching baked production health SHA. Action: finish CI, merge, verify deployment health.

The real approved order is confirmed at 1100 RUB, remote ID 25533562, article 112653. Never buy or send it again. Its initial ambiguous response was reconciled read-only, with an atomic local state repair and audit; the final parser recognizes that observed row in a live read-only test.
