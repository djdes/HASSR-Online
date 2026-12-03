# Evidence

Current delivery state: source updated to master `8257dc1d`; post-update typecheck and targeted gate are running. The previous base `00bc2b50` passed both. This draft is not a completion claim.

## Root cause and immediate repair
Read-only production inspection found the reported organization's registering user had `platformSections=["crm"]`, `platformSalesHead=true`, no named platform role, and a grant at 2026-11-18 01:32:08.906 UTC. The access audit and the company-match seed completion marker were recorded at the same time. Registration/invoice events explicitly select the `sales` audience, which included that flag.

The owner-requested data repair removed this exact access and incremented the session version in one transaction, with `platform.access.revoke` audit. A separate read-only query confirms empty sections, no sales-head flag, and no customer Telegram chat in the legacy env destinations: `raw/production-check.json`. No passwords, customer addresses, or chat IDs are stored here. Both allowed accounts are active; Alexey has Telegram linked, while admin has email delivery until they link Telegram.

## Acceptance evidence
- AC1: `src/lib/platform-admin.test.ts` checks the allowlist plus role requirement, stale flag rejection, both channels, ignored env bypasses, immediate revocation, and fail-closed DB behavior. Active/non-archived filtering is asserted. Existing CRM audience tests pass.
- AC2: The deploy seed no longer searches companies/requisites/memberships. Its narrowly guarded, audited repair applies only to the exact reported grant and is a no-op on the repaired production record. Named/changed roles are preserved. `rop.test.ts` checks the explicit-account-only seed.
- AC3: `root-employee-editor.test.ts` executes the real transpiled route with dependency fixtures: administrator denial, tenant isolation, ROOT protection, invalid/extra privilege fields, owner/self/archive protection, tariff seats, phone normalization, transaction audit, session invalidation, offboarding and phone autolink. The real UI is rendered in `raw/editor-{light,dark}.png` with fixture data; no customer editing occurred during testing.
- AC4: Real `StaffAddFlowDialog` and the real employee editor are bundled with source theme styles in `raw/check-ui.cjs`. Computed input backgrounds are identical and white in light mode, themed and readable in dark mode. See `raw/ui-results.json` and four screenshots. All 12 design-system tests pass.
- AC5: Translations were added to ru/en/uz and the repository generators/checks were run. On the previous base, the fresh targeted gate selected all 89 related test files and passed 439 tests, zero failures; typecheck passed with exit code 0. Post-master-update results replace `raw/final-gate.txt` and `raw/typecheck.txt` when complete. Targeted ESLint passed. AC5 remains UNKNOWN until the current rerun finishes.

## Gate environment
Dependencies provided by the machine had an outdated generated Prisma client. Generated an isolated local client from this repository's current schema; shared dependency clients were not modified. Windows checkout line endings required regenerating existing locale artifacts before their string-normalization checks. Those generated locale artifacts have no semantic diff.

The default 80-test cutoff escalated a small change to the full suite. Cancelled that unrelated full run and used the gate's documented `TEST_CHANGED_MAX_TESTS=120` setting with `TEST_CONCURRENCY=4` to run every selected file, preserving core-file and changed-code thresholds. No tests were removed or disabled, and the complete 89-file plan passed. The hook must use the same setting.

## Delivery limits
No schema change. PR merge and deployment status are reported separately; local evidence does not assert an unperformed production deployment.
