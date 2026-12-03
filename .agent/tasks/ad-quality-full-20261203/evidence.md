# Evidence

Frozen scope: `spec.md`. Base: `origin/master` at `5da3dd06`.

## Acceptance review against current code

- AC1 PASS: `AdPostAnalysis` is the first section of the editor sidebar. It uses the shared `analyzePost` engine and `WESETUP_BRAND`, renders the real overall score, six metrics, character/read-time counters, issues and fragments, per-rule/bulk fixes, passed checks, and comparison against other saved drafts. Empty groups show no fabricated score. Unscheduled posts have no timing/frequency checks.
- AC2 PASS: full post, button text and existing-image selection are persisted separately with schema defaults for old records. The ready creative initializes the editor. Fixes modify only `postText`; short Direct fields, destination and spending remain separate. Existing Direct technical checks are expandable and transfer guards remain in place.
- AC3 PASS: review/rewrite uses durable gateway jobs with brand instructions, finite numeric score validation and explicit proposal application. The stored source must match the current post. Saving an edited post invalidates its review. Polling does not automatically apply a proposal. Only the post is updated when the user applies it; existing operation locks, role guards and checkpoints remain.
- AC4 PASS: new messages are present in ru/en/uz, generated contract checked. Current code passed typecheck and all selected tests in the fresh verification. Delivery uses the task PR into master; no schema migration or environment change is required.

## Raw checks

- `unit.log`: 26 tests pass, 0 failures, including full analysis, duplicate detection, safe corrections, backwards defaults and malformed review rejection.
- `tests.log`: initial targeted pass, 73 files, 326 tests pass, 0 failures.
- `typecheck.log`: initial typecheck, exit 0.
- `typecheck-fresh.log`: fresh current-code typecheck after the final implementation changes, exit 0.
- `gate-fresh.log`: fresh `npm run test:gate`, 73 files, 326 tests pass, 0 failures; exit 0. `TEST_CHANGED_MAX_TESTS=140` permits running the entire selected set without escalating unrelated work to the full suite. No selected tests were omitted.
- `i18n-check.log`: generated catalog check, exit 0. `i18n.log` and `locales.log` record generation.
- `git diff --cached --check`: exit 0.

Fresh verification included code inspection of the page boundary, client editor, review endpoint/handler and unchanged Direct transfer guards. Browser rendering and live AI/Direct write operations were not exercised in this pass. No paid advertising was created or activated.

## CI freshness correction

The initial Linux run passed typecheck and 8095 tests. The only two failures were generated CSS freshness checks (see `ci-failure.txt`). Regenerated both files after merging master at ecf18336: only their source-file-count comments changed. Both CSS test files now pass all 6 tests (`css-fresh.log`). The generated translation contract was also checked after merging; its physical LF output was restored using the generator, with no tracked content difference (`i18n-after-ci.log`, exit 0).

Fresh integrated-code verification: `typecheck-after-ci.log` exit 0; `gate-after-ci.log` exit 0, 332 tests in 75 files pass, 0 failures. This includes both originally failing CSS checks. No application behavior or test baseline was changed for the correction. The updated PR must still pass its Linux check before merge.

## Final master synchronization

Linux CI passed on 38387df7, including typecheck, complete tests and build (`linux-ci-pass.json`). Master subsequently advanced with two independent SEO fixes. Merged master at 84b567bb without conflicts (merge 7892a9a8); both generated CSS checks still pass without regeneration. Fresh `typecheck-master-final.log` exits 0 and `gate-master-final.log` passes 332 tests in 75 files, 0 failures. No application changes were needed for this synchronization. The new PR head must pass CI before merge.

## Stable CSS metadata correction (CSS1–CSS3 PASS)

Run 47093959245 tested another advanced merge ref and failed only borderless freshness (8130 tests passed). Merged master 3bb3ff49 and removed incidental file counts from generated CSS comments. Rule/colour counts, CLI diagnostics and exact CSS comparison remain. The isolated fixture tests both adding a file that reuses existing style tokens (both checks pass) and adding new colours (both checks reject stale output). `css-stability-test.log`: 7 tests pass; `css-reuse-regression.log`: final strengthened fixture passes.

Fresh supported-runtime verification (`npx --yes --package=node@22 -- npm run typecheck`) exits 0 in `typecheck-css-stable-final.log`. `gate-css-stable-final.log`: 333 tests pass in 76 files, 0 failures; translation contract check exits 0 (`i18n-css-stable.log`). One intermediate local gate failure was physical CRLF formatting in merged extra-locale catalogs; the standard locale generator normalized those files without a tracked content change (`locales-css-stable.log`, `extra-locales-fixed.log`). No baseline or check was disabled. The updated Linux CI remains required before merge.

## Master #409 race resolution

Full Linux typecheck, tests and build passed on 3e7f337e (`linux-ci-stable-pass.json`). Master advanced to 4f74a26c between the readiness read and merge action; the host correctly refused the conflicting merge. Merged that master and resolved only the generated borderless header through `node scripts/gen-borderless.mjs`. No CSS rules changed. Fresh supported-runtime typecheck passes (`typecheck-master409.log`, exit 0); targeted gate passes 341 tests in 77 files with 0 failures (`gate-master409.log`). No unresolved merge paths remain. The updated PR requires green CI before merging.
