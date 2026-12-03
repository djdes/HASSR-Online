# Resolved during implementation

- The first duplicate-post test failed because the shared SMM engine suppresses an identical recent text to avoid comparing an edited post with itself. The ad editor already excludes the current record by ID. Added an opt-in `includeIdentical` context flag and enabled it only for this caller. Existing SMM callers retain their behavior. The repeated unit run passes (26 tests).
- Initial Windows check runs exposed existing CRLF-sensitive source assertions outside this feature. Physical line endings were normalized without a tracked content change; those unrelated files are not included in the change.

No live Yandex.Direct write requests were made while verifying this feature.

## CI follow-up

The Linux CI run on bd6b98aa passed typecheck and 8095 tests but failed the two generated CSS freshness tests. Adding source files changes the generators' header file counts even without adding colours. Ran `npm run borderless` and `npm run palette:neutral`; only the two generated header counts changed. Fresh direct execution of both CSS test files passes. Also merged current master (cold-sensor feature) without conflicts before revalidating the integrated branch. No tests or baselines were disabled or changed.

## Merge-ref counter instability

Run 47093959245 passed typecheck and 8130 tests but borderless freshness failed again. GitHub tests the merge ref: master added inspection source files after the local validation, changing only a generated comment's file counter. Merged master 3bb3ff49 and removed source-file counts from the two generated headers. Colour/rule counts and strict CSS output comparison remain; CLI scan counts remain. An isolated fixture test verifies that unrelated source additions preserve freshness and actual new colour tokens still invalidate both generators. All 7 CSS tests pass. See css-stability-spec.md for the bounded correction scope.

## Concurrent master merge at final delivery

The full Linux check passed on 3e7f337e. Initial readiness read reported mergeable, no missing checks, no unresolved threads and no commits behind master. Before the merge action completed, PR #409 advanced master to 4f74a26c and conflicted with the generated borderless header. The host refused the merge. Merged the new master and resolved the generated file only with its repo generator; no manual CSS or master-code edits were made.
