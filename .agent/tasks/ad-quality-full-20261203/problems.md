# Resolved during implementation

- The first duplicate-post test failed because the shared SMM engine suppresses an identical recent text to avoid comparing an edited post with itself. The ad editor already excludes the current record by ID. Added an opt-in `includeIdentical` context flag and enabled it only for this caller. Existing SMM callers retain their behavior. The repeated unit run passes (26 tests).
- Initial Windows check runs exposed existing CRLF-sensitive source assertions outside this feature. Physical line endings were normalized without a tracked content change; those unrelated files are not included in the change.

No live Yandex.Direct write requests were made while verifying this feature.

## CI follow-up

The Linux CI run on bd6b98aa passed typecheck and 8095 tests but failed the two generated CSS freshness tests. Adding source files changes the generators' header file counts even without adding colours. Ran `npm run borderless` and `npm run palette:neutral`; only the two generated header counts changed. Fresh direct execution of both CSS test files passes. Also merged current master (cold-sensor feature) without conflicts before revalidating the integrated branch. No tests or baselines were disabled or changed.
