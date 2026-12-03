# Verification findings

- Initial npm ci installed dependencies but its POSIX prepare script failed under Windows cmd. Reran prepare with Git Bash, and Prisma generation directly with Node.
- Targeted selection includes 90 related tests because dictionaries/platform ACL affect many consumers. The default 80-test limit delegates to Bash/full suite, unavailable on default Windows PATH. Running the same full selected set with TEST_CHANGED_MAX_TESTS=120, no tests removed, and bounded concurrency.
- First related pass: 422 pass, 23 failures. Existing exact-source fixtures depend on LF, and normalized translated catalogs require regeneration. Normalize working-tree line endings (no source content changes), run repo locale generator, then rerun current checks. No baselines or assertions relaxed.
